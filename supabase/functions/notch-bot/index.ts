// Studio Notch WhatsApp bot as one Supabase Edge Function.
//
//   GET  /notch-bot/health      is it alive (add the X-Bot-Secret header for a full check)
//   GET  /notch-bot/webhook     Meta's one-time verification
//   POST /notch-bot/webhook     customer messages from Meta
//   POST /notch-bot/leads/new   a new row from the lead sheet   (X-Bot-Secret)
//   POST /notch-bot/followups   the 30-minute reminder timer    (X-Bot-Secret)
//   POST /notch-bot/designers/run   the designer messaging timer (X-Bot-Secret)
import Anthropic from "npm:@anthropic-ai/sdk@^1.17.0";
import { createClient } from "npm:@supabase/supabase-js@2";

import { ClaudeAgent } from "./agent.ts";
import { Bot } from "./bot.ts";
import { loadSettings, REQUIRED_SECRETS } from "./config.ts";
import { KNOWLEDGE } from "./knowledge.ts";
import { DesignerOutreach } from "./outreach.ts";
import { SupabaseOutreachStore } from "./outreach_store_supabase.ts";
import { handleRequest } from "./router.ts";
import { SheetClient } from "./sheet.ts";
import { SupabaseStore } from "./store_supabase.ts";
import { WhatsAppClient } from "./whatsapp.ts";

// deno-lint-ignore no-explicit-any
declare const EdgeRuntime: any;

const env = (name: string) => Deno.env.get(name);

/** The key that lets the function read and write its tables regardless of dashboard access rules. */
function serviceKey(): string {
  const legacy = env("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(env("SUPABASE_SECRET_KEYS") ?? "{}");
    return keys.default ?? Object.values(keys)[0] ?? "";
  } catch {
    return "";
  }
}

const settings = loadSettings(env);
const db = createClient(env("SUPABASE_URL") ?? "", serviceKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});
const store = new SupabaseStore(db);
const whatsapp = new WhatsAppClient(settings.waToken, settings.waPhoneNumberId, settings.graphVersion);
const outreach = new DesignerOutreach(settings, new SupabaseOutreachStore(db), whatsapp);

// Showroom information: the dashboard's saved copy if there is one, else the bundled file.
// Kept for five minutes so the prompt stays identical between messages and its cache is reused.
let knowledgeCache: { text: string; at: number } | null = null;
async function knowledge(): Promise<string> {
  if (knowledgeCache && Date.now() - knowledgeCache.at < 5 * 60_000) return knowledgeCache.text;
  let text = KNOWLEDGE;
  try {
    text = (await store.getKnowledge()) ?? KNOWLEDGE;
  } catch (error) {
    console.error("Could not read saved showroom information, using the bundled copy:", error);
  }
  knowledgeCache = { text, at: Date.now() };
  return text;
}

const bot = new Bot(
  settings,
  store,
  whatsapp,
  new SheetClient(settings.sheetWebappUrl, settings.botSecret),
  new ClaudeAgent(
    // One retry and a 45 second limit keep a slow reply inside the function's time limit.
    new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), maxRetries: 1, timeout: 45_000 }),
    settings.claudeModel,
    settings.claudeEffort,
    knowledge,
  ),
);

async function deepHealth(): Promise<Record<string, unknown>> {
  let database = "ok";
  try {
    await store.seenMessage("health-check");
  } catch (error) {
    database = String(error);
  }
  return {
    database,
    missing_secrets: REQUIRED_SECRETS.filter((name) => !env(name)),
    model: settings.claudeModel,
    first_template: settings.templateFirst,
    sheet_connected: Boolean(settings.sheetWebappUrl),
    sales_alerts: Boolean(settings.salesAlertNumber),
    designer_templates: {
      product: settings.templateDesignerProduct || null,
      catalogue: settings.templateDesignerCatalogue || null,
      festival: settings.templateDesignerFestival || null,
    },
  };
}

Deno.serve(async (request) => {
  try {
    return await handleRequest(request, bot, {
      background: (work) => EdgeRuntime.waitUntil(work),
      deepHealth,
      outreach,
    });
  } catch (error) {
    console.error("Request failed:", error);
    return new Response(JSON.stringify({ error: "Internal error" }), {
      status: 500, headers: { "Content-Type": "application/json" },
    });
  }
});
