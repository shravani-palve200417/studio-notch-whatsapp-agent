// HTTP routes: Meta's webhook, the sheet's new-lead call, the follow-up timer and a health check.
import type { Bot } from "./bot.ts";
import type { DesignerOutreach } from "./outreach.ts";
import { extractMessages, sameText, validSignature } from "./whatsapp.ts";

export const FUNCTION_NAME = "notch-bot";

export interface RouterOptions {
  /** Keep working after the response has been sent (EdgeRuntime.waitUntil). */
  background: (work: Promise<unknown>) => void;
  /** Extra detail for an authorised /health call: database reachable, missing secrets. */
  deepHealth?: () => Promise<Record<string, unknown>>;
  /** Interior designer messaging. Messages from a designer's number go here instead of to the sales chat. */
  outreach?: DesignerOutreach;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function hasSecret(request: Request, bot: Bot): boolean {
  const given = request.headers.get("X-Bot-Secret");
  return Boolean(bot.settings.botSecret && given && sameText(given, bot.settings.botSecret));
}

/** The path after the function name: /functions/v1/notch-bot/webhook and /notch-bot/webhook both give /webhook. */
export function routePath(url: URL): string {
  const marker = `/${FUNCTION_NAME}`;
  const at = url.pathname.lastIndexOf(marker);
  const rest = at >= 0 ? url.pathname.slice(at + marker.length) : url.pathname;
  return rest.replace(/\/+$/, "") || "/";
}

export async function handleRequest(request: Request, bot: Bot, options: RouterOptions): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${routePath(url)}`;

  if (route === "GET /health" || route === "GET /") {
    if (options.deepHealth && hasSecret(request, bot)) return json({ ok: true, ...(await options.deepHealth()) });
    return json({ ok: true });
  }

  if (route === "GET /webhook") {
    // Meta calls this once when you save the webhook URL in the app dashboard.
    const token = url.searchParams.get("hub.verify_token") ?? "";
    const expected = bot.settings.waVerifyToken;
    if (url.searchParams.get("hub.mode") === "subscribe" && expected && sameText(token, expected)) {
      return new Response(url.searchParams.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
    }
    return json({ error: "Verification failed" }, 403);
  }

  if (route === "POST /webhook") {
    const body = new Uint8Array(await request.arrayBuffer());
    const secret = bot.settings.waAppSecret;
    // Without the app secret nobody can prove a message came from Meta, so refuse them all.
    if (!secret || !await validSignature(secret, body, request.headers.get("X-Hub-Signature-256"))) {
      return json({ error: "Bad signature" }, 403);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    // Answer Meta straight away and do the work afterwards, or Meta retries the delivery.
    for (const message of extractMessages(payload)) {
      options.background(
        (async () => {
          let fromDesigner = false;
          try {
            fromDesigner = Boolean(
              options.outreach && await options.outreach.handleInbound(message.phone, message.text, message.wa_id),
            );
          } catch (error) {
            // A fault on the designer side must never stop a customer getting a reply.
            console.error("Designer check failed, treating the message as a customer enquiry:", error);
          }
          if (fromDesigner) return;
          await bot.handleInbound(message.phone, message.text, message.wa_id, message.name);
        })().catch((error) => console.error("Handling a customer message failed:", error)),
      );
    }
    return json({ status: "ok" });
  }

  if (route === "POST /leads/new") {
    if (!hasSecret(request, bot)) return json({ error: "Bad secret" }, 403);
    // deno-lint-ignore no-explicit-any
    let lead: any;
    try {
      lead = await request.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    const phone = lead?.phone;
    if (typeof phone !== "string" && typeof phone !== "number") return json({ error: "phone is required" }, 422);
    return json(
      await bot.handleNewLead(
        lead.row, String(lead.name ?? ""), String(phone), String(lead.interest ?? ""), String(lead.source ?? ""),
      ),
    );
  }

  if (route === "POST /followups") {
    if (!hasSecret(request, bot)) return json({ error: "Bad secret" }, 403);
    // The scheduler only waits a few seconds, so reply now and send reminders afterwards.
    options.background(
      bot.runFollowups()
        .then((sent) => console.log(`Follow-up run sent ${sent} reminder(s)`))
        .catch((error) => console.error("Follow-up run failed:", error)),
    );
    return json({ status: "started" });
  }

  if (route === "POST /designers/run") {
    if (!hasSecret(request, bot)) return json({ error: "Bad secret" }, 403);
    if (!options.outreach) return json({ error: "Designer messaging is not set up" }, 404);
    options.background(
      options.outreach.run()
        .then((sent) => console.log(`Designer run sent ${sent} message(s)`))
        .catch((error) => console.error("Designer run failed:", error)),
    );
    return json({ status: "started" });
  }

  return json({ error: "Not found" }, 404);
}
