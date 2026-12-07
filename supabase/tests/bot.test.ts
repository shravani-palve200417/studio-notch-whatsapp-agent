// Workflow tests with WhatsApp, the sheet, Claude and the database replaced by fakes.
// Run from the project folder with Node 23.6 or newer:   node --test supabase/tests/
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { type Agent, buildMessages, ClaudeAgent, runTool, type ToolActions } from "../functions/notch-bot/agent.ts";
import { Bot, HOLDING_REPLY } from "../functions/notch-bot/bot.ts";
import { DEFAULT_SETTINGS, loadSettings } from "../functions/notch-bot/config.ts";
import { handleRequest, routePath } from "../functions/notch-bot/router.ts";
import type { Lead, LeadPatch, Message, Store } from "../functions/notch-bot/store.ts";
import { extractMessages, normalisePhone, WhatsAppError } from "../functions/notch-bot/whatsapp.ts";

const PHONE = "919876543210";
const SALES = "919000000001";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeStore implements Store {
  leads: Lead[] = [];
  messages: Message[] = [];
  locks = new Set<number>();
  knowledge: string | null = null;

  createLead(phone: string, fields: LeadPatch = {}): Promise<Lead> {
    const existing = this.leads.find((l) => l.phone === phone);
    if (existing) return Promise.resolve({ ...existing });
    const lead: Lead = {
      id: this.leads.length + 1, phone, name: "", interest: "", source: "", sheet_row: null, status: "new",
      bot_paused: false, opted_out: false, followups_sent: 0, first_contact_at: null, last_outbound_at: null,
      last_inbound_at: null, budget: "", timeline: "", location: "", summary: "", answered_upto: 0,
      created_at: new Date().toISOString(), ...fields,
    };
    this.leads.push(lead);
    return Promise.resolve({ ...lead });
  }
  getLead(id: number) {
    const lead = this.leads.find((l) => l.id === id);
    return Promise.resolve(lead ? { ...lead } : null);
  }
  getLeadByPhone(phone: string) {
    const lead = this.leads.find((l) => l.phone === phone);
    return Promise.resolve(lead ? { ...lead } : null);
  }
  updateLead(id: number, fields: LeadPatch) {
    Object.assign(this.leads.find((l) => l.id === id)!, fields);
    return Promise.resolve();
  }
  leadsAwaitingReply() {
    return Promise.resolve(this.leads.filter((l) => l.status === "contacted" && !l.opted_out).map((l) => ({ ...l })));
  }
  addMessage(leadId: number, direction: "in" | "out", body: string, waId: string | null = null) {
    if (waId && this.messages.some((m) => m.wa_id === waId)) return Promise.resolve(null);
    const id = this.messages.length + 1;
    this.messages.push({ id, lead_id: leadId, direction, body, wa_id: waId, created_at: new Date().toISOString() });
    return Promise.resolve(id);
  }
  seenMessage(waId: string) {
    return Promise.resolve(this.messages.some((m) => m.wa_id === waId));
  }
  getMessages(leadId: number, limit = 40) {
    return Promise.resolve(this.messages.filter((m) => m.lead_id === leadId).slice(-limit).map((m) => ({ ...m })));
  }
  claimReplyLock(leadId: number) {
    if (this.locks.has(leadId)) return Promise.resolve(false);
    this.locks.add(leadId);
    return Promise.resolve(true);
  }
  releaseReplyLock(leadId: number) {
    this.locks.delete(leadId);
    return Promise.resolve();
  }
  getKnowledge() {
    return Promise.resolve(this.knowledge);
  }
}

type Sent = [kind: string, to: string, body: string, params?: string[]];

class FakeWhatsApp {
  sent: Sent[] = [];
  fail = false;
  sendText(to: string, body: string) {
    if (this.fail) return Promise.reject(new WhatsAppError("boom"));
    this.sent.push(["text", to, body]);
    return Promise.resolve("wamid.out");
  }
  sendTemplate(to: string, name: string, _lang: string, params: string[] = [], _header?: unknown) {
    if (this.fail) return Promise.reject(new WhatsAppError("boom"));
    this.sent.push(["template", to, name, params]);
    return Promise.resolve("wamid.out");
  }
}

class FakeSheet {
  updates: [string, Record<string, string>][] = [];
  updateRow(row: string | null, fields: Record<string, string>) {
    if (row) this.updates.push([row, fields]);
    return Promise.resolve();
  }
}

class FakeAgent implements Agent {
  replyText = "Happy to help! Which room are you furnishing?";
  calls = 0;
  error: Error | null = null;
  delayMs = 0;
  seen: string[][] = [];
  async reply(_actions: ToolActions, _lead: Lead, history: Message[]) {
    this.calls += 1;
    this.seen.push(history.filter((m) => m.direction === "in").map((m) => m.body));
    if (this.delayMs) await pause(this.delayMs);
    if (this.error) throw this.error;
    return this.replyText;
  }
}

function setup() {
  const settings = {
    ...DEFAULT_SETTINGS, waVerifyToken: "verify-me", waAppSecret: "app-secret", botSecret: "sheet-secret",
    salesAlertNumber: SALES, templateNudge1: "nudge_1", templateNudge2: "nudge_2",
  };
  const store = new FakeStore();
  const whatsapp = new FakeWhatsApp();
  const sheet = new FakeSheet();
  const agent = new FakeAgent();
  const bot = new Bot(settings, store, whatsapp, sheet, agent);
  bot.lockPollMs = 2;
  bot.lockWaitMs = 2_000;
  return { bot, store, whatsapp, sheet, agent, settings };
}

const leadOf = async (store: FakeStore) => (await store.getLeadByPhone(PHONE))!;

// ---- phone numbers ------------------------------------------------------------------

const PHONE_CASES: [string, string | null][] = [
  ["9876543210", PHONE],
  ["+91 98765 43210", PHONE],
  ["p:+919876543210", PHONE],
  ["09876543210", PHONE],
  ["12345", null],
  ["", null],
  ["1234567890", null],
  ["+971501234567", "971501234567"],
];
for (const [raw, expected] of PHONE_CASES) {
  test(`normalisePhone(${JSON.stringify(raw)})`, () => assert.equal(normalisePhone(raw), expected));
}

// ---- new leads ----------------------------------------------------------------------

test("new lead gets the first template", async () => {
  const { bot, store, whatsapp } = setup();
  assert.deepEqual(await bot.handleNewLead(5, "Priya", "98765 43210", "Dining set", "Instagram"), { status: "Contacted" });
  assert.deepEqual(whatsapp.sent, [["template", PHONE, "hello_world", []]]);
  assert.equal((await leadOf(store)).status, "contacted");
});

test("same number is not contacted twice", async () => {
  const { bot, whatsapp } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  assert.deepEqual(await bot.handleNewLead(6, "Priya", "+91" + PHONE.slice(2)), { status: "Duplicate" });
  assert.equal(whatsapp.sent.length, 1);
});

test("retry of the same row keeps its status", async () => {
  const { bot, whatsapp, sheet } = setup();
  await bot.handleNewLead("l:12345", "Priya", PHONE); // Excel rows are keyed by lead id
  assert.deepEqual(await bot.handleNewLead("l:12345", "Priya", PHONE), { status: "Contacted" });
  assert.equal(whatsapp.sent.length, 1);
  await bot.handleInbound(PHONE, "Hi", "wamid.1");
  assert.deepEqual(sheet.updates[0], ["l:12345", { Status: "Replied" }]);
});

test("bad phone and send failure are reported", async () => {
  const { bot, store, whatsapp } = setup();
  assert.deepEqual(await bot.handleNewLead(5, "X", "12345"), { status: "Invalid phone" });
  whatsapp.fail = true;
  assert.equal((await bot.handleNewLead(6, "Y", PHONE)).status, "Send failed");
  assert.equal((await leadOf(store)).status, "send_failed");
});

test("template parameters come from the lead", async () => {
  const { bot, whatsapp, settings } = setup();
  settings.templateFirst = "welcome";
  settings.templateFirstParams = ["name", "interest"];
  await bot.handleNewLead(5, "", PHONE, "Sofa");
  assert.deepEqual(whatsapp.sent[0], ["template", PHONE, "welcome", ["there", "Sofa"]]);
});

// ---- customer messages --------------------------------------------------------------

test("customer reply is answered and the sheet updated", async () => {
  const { bot, store, whatsapp, sheet, agent } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  await bot.handleInbound(PHONE, "Hi, do you have 8 seater dining tables?", "wamid.1");
  assert.deepEqual(whatsapp.sent.at(-1), ["text", PHONE, agent.replyText]);
  assert.deepEqual(sheet.updates[0], ["5", { Status: "Replied" }]);
  const history = await store.getMessages((await leadOf(store)).id);
  assert.deepEqual(history.map((m) => m.direction), ["out", "in", "out"]);
  assert.equal(store.locks.size, 0);
});

test("redelivered webhook is answered once", async () => {
  const { bot, agent } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  await bot.handleInbound(PHONE, "Hello", "wamid.1");
  await bot.handleInbound(PHONE, "Hello", "wamid.1");
  assert.equal(agent.calls, 1);
});

test("unknown number becomes a lead", async () => {
  const { bot, store, agent } = setup();
  await bot.handleInbound(PHONE, "Hi", "wamid.1", "Rahul");
  const lead = await leadOf(store);
  assert.equal(lead.name, "Rahul");
  assert.equal(lead.source, "Direct WhatsApp");
  assert.equal(agent.calls, 1);
});

test("STOP opts the customer out for good", async () => {
  const { bot, store, whatsapp, agent } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  await bot.handleInbound(PHONE, " STOP ", "wamid.1");
  await bot.handleInbound(PHONE, "hello again", "wamid.2");
  assert.equal(agent.calls, 0);
  assert.equal((await leadOf(store)).opted_out, true);
  assert.equal(whatsapp.sent.filter((s) => s[0] === "text").length, 1); // only the confirmation
});

test("handoff pauses the bot and alerts sales", async () => {
  const { bot, store, whatsapp, agent } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  await bot.handoff((await leadOf(store)).id, "Wants a discount", "Likes the Ace dining set.");
  assert.equal(whatsapp.sent.at(-1)![1], SALES);
  assert.match(whatsapp.sent.at(-1)![2], /Wants a discount/);
  await bot.handleInbound(PHONE, "Are you there?", "wamid.1");
  assert.equal(agent.calls, 0);
});

test("agent failure sends the holding reply, hands off and frees the lock", async () => {
  const { bot, store, whatsapp, agent } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  agent.error = new Error("api down");
  await bot.handleInbound(PHONE, "Hi", "wamid.1");
  assert.ok(whatsapp.sent.some((s) => s[0] === "text" && s[1] === PHONE && s[2] === HOLDING_REPLY));
  assert.equal((await leadOf(store)).bot_paused, true);
  assert.equal(store.locks.size, 0);
});

test("a message that arrives while a reply is being written still gets answered", async () => {
  const { bot, store, agent } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  agent.delayMs = 40;
  const first = bot.handleInbound(PHONE, "Hi", "wamid.1");
  await pause(15); // the first reply is being written now
  const second = bot.handleInbound(PHONE, "Do you have sofas?", "wamid.2");
  await Promise.all([first, second]);
  assert.equal(agent.calls, 2);
  assert.deepEqual(agent.seen, [["Hi"], ["Hi", "Do you have sofas?"]]);
  const lead = await leadOf(store);
  const history = await store.getMessages(lead.id);
  assert.equal(history.at(-1)!.direction, "out");
  assert.equal(lead.answered_upto, Math.max(...history.filter((m) => m.direction === "in").map((m) => m.id)));
});

test("messages sent together get one reply that covers them all", async () => {
  const { bot, agent, whatsapp } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  agent.delayMs = 20;
  await Promise.all([
    bot.handleInbound(PHONE, "Hi", "wamid.1"),
    bot.handleInbound(PHONE, "Need a sofa", "wamid.2"),
    bot.handleInbound(PHONE, "Budget 2 lakh", "wamid.3"),
  ]);
  assert.deepEqual(agent.seen.at(-1), ["Hi", "Need a sofa", "Budget 2 lakh"]);
  const replies = whatsapp.sent.filter((s) => s[0] === "text").length;
  assert.equal(replies, agent.calls);
  assert.ok(agent.calls < 3, `expected fewer than 3 replies, got ${agent.calls}`);
});

// ---- Claude's actions ---------------------------------------------------------------

test("details and booking reach the sheet", async () => {
  const { bot, store, whatsapp, sheet } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  await bot.handleInbound(PHONE, "Hi", "wamid.1");
  const leadId = (await leadOf(store)).id;
  await bot.saveDetails(leadId, { budget: "3-4 lakh", interest: "Dining set" });
  assert.deepEqual(sheet.updates.at(-1), ["5", { Budget: "3-4 lakh", Interest: "Dining set", Status: "Qualified" }]);
  await bot.bookVisit(leadId, "showroom_visit", "2026-12-05", "17:00");
  assert.equal(sheet.updates.at(-1)![1]["Next action"], "Showroom visit on 2026-12-05 at 17:00");
  assert.match(whatsapp.sent.at(-1)![2], /2026-12-05 at 17:00/);
});

test("ask_team alerts sales and keeps the bot on", async () => {
  const { bot, store, whatsapp, sheet } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  const leadId = (await leadOf(store)).id;
  const call = { name: "ask_team", id: "t1", input: { question: "Glass coffee tables near Rs 15,000?" } };
  assert.equal("is_error" in await runTool(bot, leadId, call), false);
  assert.equal(whatsapp.sent.at(-1)![1], SALES);
  assert.match(whatsapp.sent.at(-1)![2], /Glass coffee tables/);
  assert.deepEqual(sheet.updates.at(-1), ["5", { "Next action": "Team to answer: Glass coffee tables near Rs 15,000?" }]);
  assert.equal((await store.getLead(leadId))!.bot_paused, false);
});

test("tool calls are validated", async () => {
  const { bot, store } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  const leadId = (await leadOf(store)).id;
  const bad = { name: "book_visit", id: "t1", input: { kind: "callback", date: "tomorrow", time: "5pm" } };
  assert.equal((await runTool(bot, leadId, bad) as { is_error?: boolean }).is_error, true);
  const impossible = { name: "book_visit", id: "t2", input: { kind: "callback", date: "2026-02-31", time: "17:00" } };
  assert.equal((await runTool(bot, leadId, impossible) as { is_error?: boolean }).is_error, true);
  const missing = { name: "ask_team", id: "t3", input: {} };
  assert.equal((await runTool(bot, leadId, missing) as { is_error?: boolean }).is_error, true);
  assert.equal((await store.getLead(leadId))!.status, "contacted");
  const good = { name: "book_visit", id: "t4", input: { kind: "callback", date: "2026-12-05", time: "17:00" } };
  assert.equal("is_error" in await runTool(bot, leadId, good), false);
  assert.equal((await store.getLead(leadId))!.status, "visit_booked");
});

// ---- follow-ups ---------------------------------------------------------------------

const hoursAfter = (start: Date, hours: number) => new Date(start.getTime() + hours * 3_600_000);

test("follow-ups go out on schedule then stop", async () => {
  const { bot, store, whatsapp } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  const leadId = (await leadOf(store)).id;
  const start = new Date("2026-12-01T07:00:00Z"); // 12:30 in India
  await store.updateLead(leadId, { first_contact_at: start.toISOString() });

  assert.equal(await bot.runFollowups(hoursAfter(start, 2)), 0);
  assert.equal(await bot.runFollowups(hoursAfter(start, 24)), 1);
  assert.equal(await bot.runFollowups(hoursAfter(start, 25)), 0);
  assert.equal(await bot.runFollowups(hoursAfter(start, 72)), 1);
  assert.deepEqual(whatsapp.sent.slice(1).map((s) => s[2]), ["nudge_1", "nudge_2"]);
  assert.equal(await bot.runFollowups(hoursAfter(start, 120)), 0);
  assert.equal((await store.getLead(leadId))!.status, "no_response");
});

test("no follow-ups at night or after a reply", async () => {
  const { bot, store } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  const leadId = (await leadOf(store)).id;
  const start = new Date("2026-12-01T07:00:00Z");
  await store.updateLead(leadId, { first_contact_at: start.toISOString() });
  assert.equal(await bot.runFollowups(hoursAfter(start, 36)), 0); // 00:30 in India
  await bot.handleInbound(PHONE, "Hi", "wamid.1");
  assert.equal(await bot.runFollowups(hoursAfter(start, 48)), 0);
});

// ---- Claude request -----------------------------------------------------------------

test("history starts with the customer and alternates", () => {
  const rows = [
    { direction: "out" as const, body: "[template]" },
    { direction: "in" as const, body: "Hi" },
    { direction: "in" as const, body: "Need a sofa" },
    { direction: "out" as const, body: "Sure!" },
  ];
  assert.deepEqual(buildMessages(rows), [
    { role: "user", content: "Hi\nNeed a sofa" },
    { role: "assistant", content: "Sure!" },
  ]);
});

test("the Claude call runs tools, then returns the final text", async () => {
  const { bot, store } = setup();
  await bot.handleNewLead(5, "Priya", PHONE);
  const lead = await leadOf(store);
  // deno-lint-ignore no-explicit-any
  const requests: any[] = [];
  const responses = [
    {
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "t1", name: "save_lead_details", input: { budget: "2 lakh" } }],
    },
    { stop_reason: "end_turn", content: [{ type: "text", text: "Noted, thank you!" }] },
  ];
  const client = {
    beta: {
      messages: {
        // deno-lint-ignore no-explicit-any
        create: (params: any) => {
          requests.push(structuredClone(params));
          return Promise.resolve(responses[requests.length - 1]);
        },
      },
    },
  };
  // deno-lint-ignore no-explicit-any
  const agent = new ClaudeAgent(client as any, "claude-opus-5-5", "low", () => Promise.resolve("Open 11 to 8."));
  const history = [{ id: 1, lead_id: lead.id, direction: "in" as const, body: "Budget is 2 lakh", wa_id: null, created_at: "" }];
  assert.equal(await agent.reply(bot, lead, history), "Noted, thank you!");

  assert.equal((await store.getLead(lead.id))!.budget, "2 lakh");
  assert.equal(requests.length, 2);
  const first = requests[0];
  assert.equal(first.model, "claude-opus-5-5");
  assert.deepEqual(first.output_config, { effort: "low" });
  assert.deepEqual(first.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(first.fallbacks, "default");
  assert.equal(first.thinking, undefined);
  assert.match(first.system[0].text, /Open 11 to 8\./);
  assert.deepEqual(first.system[0].cache_control, { type: "ephemeral" });
  assert.match(first.system[1].text, /Name: Priya/);
  assert.deepEqual(first.messages, [{ role: "user", content: "Budget is 2 lakh" }]);
  const toolResult = requests[1].messages.at(-1);
  assert.equal(toolResult.role, "user");
  assert.deepEqual(toolResult.content, [{ type: "tool_result", tool_use_id: "t1", content: "Saved." }]);
});

// ---- HTTP layer ---------------------------------------------------------------------

const BASE = "https://example.supabase.co/functions/v1/notch-bot";
const WEBHOOK = {
  entry: [{
    changes: [{
      value: {
        contacts: [{ wa_id: PHONE, profile: { name: "Priya" } }],
        messages: [{ from: PHONE, id: "wamid.9", type: "text", text: { body: "Hello" } }],
      },
    }],
  }],
};

function http(bot: Bot) {
  const work: Promise<unknown>[] = [];
  const call = (path: string, init?: RequestInit) =>
    handleRequest(new Request(BASE + path, init), bot, {
      background: (p) => void work.push(p),
      deepHealth: () => Promise.resolve({ database: "ok" }),
    });
  return { call, settle: () => Promise.all(work) };
}

const sign = (body: string) => "sha256=" + createHmac("sha256", "app-secret").update(body).digest("hex");

test("paths work with and without the /functions/v1 prefix", () => {
  assert.equal(routePath(new URL("https://x.supabase.co/functions/v1/notch-bot/webhook")), "/webhook");
  assert.equal(routePath(new URL("http://localhost/notch-bot/leads/new/")), "/leads/new");
  assert.equal(routePath(new URL("http://localhost/notch-bot")), "/");
});

test("extractMessages ignores status updates", () => {
  assert.deepEqual(extractMessages(WEBHOOK), [{ phone: PHONE, wa_id: "wamid.9", name: "Priya", text: "Hello" }]);
  assert.deepEqual(extractMessages({ entry: [{ changes: [{ value: { statuses: [{ status: "read" }] } }] }] }), []);
});

test("webhook verification", async () => {
  const { call } = http(setup().bot);
  const ok = await call("/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42");
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), "42");
  assert.equal((await call("/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42")).status, 403);
});

test("webhook checks the signature, answers Meta at once, then replies", async () => {
  const { bot, whatsapp, agent } = setup();
  const { call, settle } = http(bot);
  const body = JSON.stringify(WEBHOOK);
  const bad = await call("/webhook", { method: "POST", body, headers: { "X-Hub-Signature-256": "sha256=bad" } });
  assert.equal(bad.status, 403);
  assert.equal((await call("/webhook", { method: "POST", body })).status, 403);
  agent.delayMs = 20;
  const ok = await call("/webhook", { method: "POST", body, headers: { "X-Hub-Signature-256": sign(body) } });
  assert.equal(ok.status, 200);
  assert.equal(whatsapp.sent.length, 0); // the reply is written after Meta has its answer
  await settle();
  assert.deepEqual(whatsapp.sent.at(-1), ["text", PHONE, agent.replyText]);
});

test("webhook refuses everything when the app secret is not set", async () => {
  const { bot, settings } = setup();
  settings.waAppSecret = "";
  const body = JSON.stringify(WEBHOOK);
  const response = await http(bot).call("/webhook", { method: "POST", body, headers: { "X-Hub-Signature-256": sign(body) } });
  assert.equal(response.status, 403);
});

test("new lead endpoint needs the secret", async () => {
  const { call } = http(setup().bot);
  const body = JSON.stringify({ row: 7, name: "Priya", phone: "9876543210" });
  assert.equal((await call("/leads/new", { method: "POST", body })).status, 403);
  const ok = await call("/leads/new", { method: "POST", body, headers: { "X-Bot-Secret": "sheet-secret" } });
  assert.deepEqual(await ok.json(), { status: "Contacted" });
  const noPhone = await call("/leads/new", { method: "POST", body: "{}", headers: { "X-Bot-Secret": "sheet-secret" } });
  assert.equal(noPhone.status, 422);
});

test("follow-up endpoint needs the secret and runs in the background", async () => {
  const { bot } = setup();
  let runs = 0;
  bot.runFollowups = () => Promise.resolve(runs += 1);
  const { call, settle } = http(bot);
  assert.equal((await call("/followups", { method: "POST" })).status, 403);
  const ok = await call("/followups", { method: "POST", headers: { "X-Bot-Secret": "sheet-secret" } });
  assert.deepEqual(await ok.json(), { status: "started" });
  await settle();
  assert.equal(runs, 1);
});

test("health is public, the full check needs the secret, unknown paths are 404", async () => {
  const { call } = http(setup().bot);
  assert.deepEqual(await (await call("/health")).json(), { ok: true });
  const deep = await call("/health", { headers: { "X-Bot-Secret": "sheet-secret" } });
  assert.deepEqual(await deep.json(), { ok: true, database: "ok" });
  assert.equal((await call("/nope")).status, 404);
});

test("settings come from secrets, with defaults", () => {
  const values: Record<string, string> = {
    WA_TEMPLATE_FIRST: " enquiry_welcome ", WA_TEMPLATE_FIRST_PARAMS: "name, interest",
    SALES_ALERT_NUMBER: "+91 90000 00001", DESIGNER_ALERT_NUMBER: "+91 90000-00002", NUDGE1_HOURS: "12",
  };
  const settings = loadSettings((name) => values[name]);
  assert.equal(settings.templateFirst, "enquiry_welcome");
  assert.deepEqual(settings.templateFirstParams, ["name", "interest"]);
  assert.equal(settings.salesAlertNumber, SALES);
  assert.equal(settings.designerAlertNumber, "919000000002");
  assert.equal(settings.nudge1Hours, 12);
  assert.equal(settings.nudge2Hours, 72);
  assert.equal(settings.claudeModel, "claude-opus-5-5");
});
