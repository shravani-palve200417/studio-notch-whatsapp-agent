// The lead workflow: first contact, replies, handoff and follow-ups.
import type { Agent, ToolActions } from "./agent.ts";
import type { Settings } from "./config.ts";
import type { Sheet } from "./sheet.ts";
import { type Lead, type LeadPatch, nowIso, type Store } from "./store.ts";
import { normalisePhone, type WhatsApp, WhatsAppError } from "./whatsapp.ts";

const OPT_OUT_WORDS = new Set(["stop", "unsubscribe", "stop messages", "do not message", "dont message"]);
export const HOLDING_REPLY = "Thank you for your message. One of our team members will get back to you shortly.";
export const OPT_OUT_REPLY = "You won't receive further messages from us. Thank you.";
const QUIET_BEFORE_HOUR = 10; // follow-ups only go out 10:00 to 20:00 India time
const QUIET_FROM_HOUR = 20;
const IST_OFFSET_MS = 5.5 * 3600 * 1000;

const SHEET_HEADERS: Record<string, string> = {
  interest: "Interest", budget: "Budget", timeline: "Timeline", location: "Location", summary: "Chat summary",
};

export class Bot implements ToolActions {
  settings: Settings;
  store: Store;
  whatsapp: WhatsApp;
  sheet: Sheet;
  agent: Agent;
  // Reply lock timings. A lock outlives a crashed run by lockSeconds at most.
  lockSeconds = 150;
  lockWaitMs = 100_000;
  lockPollMs = 1_500;

  constructor(settings: Settings, store: Store, whatsapp: WhatsApp, sheet: Sheet, agent: Agent) {
    this.settings = settings;
    this.store = store;
    this.whatsapp = whatsapp;
    this.sheet = sheet;
    this.agent = agent;
  }

  // ---- new lead from the sheet -------------------------------------------------

  /** Send the first template to a new lead. The returned status is written to the sheet. */
  async handleNewLead(
    rowRaw: string | number | null | undefined, name: string, phoneRaw: string, interest = "", source = "",
  ): Promise<{ status: string; error?: string }> {
    const row = rowRaw === null || rowRaw === undefined || String(rowRaw).trim() === "" ? null : String(rowRaw).trim();
    const phone = normalisePhone(phoneRaw);
    if (!phone) return { status: "Invalid phone" };
    const existing = await this.store.getLeadByPhone(phone);
    if (existing) {
      if (row && existing.sheet_row === row && existing.status !== "send_failed") {
        // The sheet is retrying a row we already handled; don't relabel it a duplicate.
        return { status: "Contacted" };
      }
      return { status: "Duplicate" };
    }

    const lead = await this.store.createLead(phone, {
      name: name.trim(), interest: interest.trim(), source: source.trim(), sheet_row: row,
    });
    const template = this.settings.templateFirst;
    try {
      await this.whatsapp.sendTemplate(
        phone, template, this.settings.templateLang, templateParams(lead, this.settings.templateFirstParams),
      );
    } catch (error) {
      if (!(error instanceof WhatsAppError)) throw error;
      await this.store.updateLead(lead.id, { status: "send_failed" });
      return { status: "Send failed", error: error.message };
    }

    const now = nowIso();
    await this.store.addMessage(lead.id, "out", `[Greeting template '${template}' sent]`);
    await this.store.updateLead(lead.id, { status: "contacted", first_contact_at: now, last_outbound_at: now });
    return { status: "Contacted" };
  }

  // ---- customer message from the webhook ---------------------------------------

  async handleInbound(phone: string, text: string, waId: string | null, name = ""): Promise<void> {
    if (!phone || !text) return;
    if (waId && await this.store.seenMessage(waId)) return; // Meta redelivers webhooks; answer each once

    // Someone who messaged the number directly, without filling a form, becomes a lead too.
    const lead = await this.store.getLeadByPhone(phone) ??
      await this.store.createLead(phone, { name, source: "Direct WhatsApp", status: "replied" });
    if (await this.store.addMessage(lead.id, "in", text, waId) === null) return;
    await this.store.updateLead(lead.id, { last_inbound_at: nowIso() });

    if (lead.opted_out) return;
    if (OPT_OUT_WORDS.has(text.trim().toLowerCase())) {
      await this.store.updateLead(lead.id, { opted_out: true, status: "opted_out" });
      await this.say(lead, OPT_OUT_REPLY);
      await this.sheet.updateRow(lead.sheet_row, { Status: "Opted out" });
      return;
    }
    if (["contacted", "no_response", "new", "send_failed"].includes(lead.status)) {
      await this.store.updateLead(lead.id, { status: "replied" });
      await this.sheet.updateRow(lead.sheet_row, { Status: "Replied" });
    }
    if (lead.bot_paused) return; // a salesperson owns this chat now

    await this.answer(lead.id);
  }

  /**
   * Reply to everything the customer has sent that is not answered yet. Each message
   * starts its own function run, so a database lock keeps the runs for one customer in
   * a queue, and answered_upto tells a later run its message was already covered.
   */
  async answer(leadId: number): Promise<void> {
    if (!await this.waitForLock(leadId)) {
      console.error(`Gave up waiting for the reply lock on lead ${leadId}`);
      return;
    }
    try {
      const lead = await this.store.getLead(leadId);
      if (!lead || lead.bot_paused || lead.opted_out) return;
      const history = await this.store.getMessages(leadId);
      const newest = Math.max(0, ...history.filter((m) => m.direction === "in").map((m) => m.id));
      if (newest <= lead.answered_upto) return; // an earlier run already answered this message

      let reply: string;
      try {
        reply = await this.agent.reply(this, lead, history);
      } catch (error) {
        console.error(`Agent failed for lead ${leadId}:`, error);
        await this.store.updateLead(leadId, { answered_upto: newest });
        await this.say(lead, HOLDING_REPLY);
        await this.handoff(leadId, "The assistant hit an error", "Please pick up this chat.");
        return;
      }
      await this.store.updateLead(leadId, { answered_upto: newest });
      await this.say(lead, reply);
    } finally {
      await this.store.releaseReplyLock(leadId);
    }
  }

  async waitForLock(leadId: number): Promise<boolean> {
    const deadline = Date.now() + this.lockWaitMs;
    while (true) {
      if (await this.store.claimReplyLock(leadId, this.lockSeconds)) return true;
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, this.lockPollMs));
    }
  }

  async say(lead: Lead, text: string): Promise<void> {
    try {
      await this.whatsapp.sendText(lead.phone, text);
    } catch (error) {
      if (!(error instanceof WhatsAppError)) throw error;
      console.error(`Could not send reply to lead ${lead.id}: ${error.message}`);
      return;
    }
    await this.store.addMessage(lead.id, "out", text);
    await this.store.updateLead(lead.id, { last_outbound_at: nowIso() });
  }

  // ---- actions Claude can take --------------------------------------------------

  async saveDetails(leadId: number, fields: Record<string, string>): Promise<void> {
    const patch: LeadPatch = {};
    const update: Record<string, string> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (!(key in SHEET_HEADERS)) continue;
      (patch as Record<string, string>)[key] = value;
      update[SHEET_HEADERS[key]] = value;
    }
    if (Object.keys(patch).length === 0) return;
    await this.store.updateLead(leadId, patch);
    const lead = await this.mustGetLead(leadId);
    if (lead.status === "replied") {
      await this.store.updateLead(leadId, { status: "qualified" });
      update.Status = "Qualified";
    }
    await this.sheet.updateRow(lead.sheet_row, update);
  }

  /** Tell a salesperson the customer is waiting on an answer. The bot keeps the chat. */
  async askTeam(leadId: number, question: string): Promise<void> {
    const lead = await this.mustGetLead(leadId);
    await this.sheet.updateRow(lead.sheet_row, { "Next action": `Team to answer: ${question}` });
    await this.alertSales(`Customer waiting on an answer: ${lead.name || "Customer"} (+${lead.phone}). ${question}`);
  }

  async bookVisit(leadId: number, kind: string, date: string, time: string, notes = ""): Promise<void> {
    const lead = await this.mustGetLead(leadId);
    const label = kind === "showroom_visit" ? "Showroom visit" : "Callback";
    await this.store.updateLead(leadId, { status: "visit_booked" });
    await this.sheet.updateRow(
      lead.sheet_row, { Status: `${label} booked`, "Next action": `${label} on ${date} at ${time}` },
    );
    await this.alertSales(
      `${label} booked: ${lead.name || "Customer"} (+${lead.phone}) on ${date} at ${time}. ` +
        `Interest: ${lead.interest || "not stated"}. ${notes}`,
    );
  }

  async handoff(leadId: number, reason: string, summary: string): Promise<void> {
    const lead = await this.mustGetLead(leadId);
    await this.store.updateLead(leadId, { status: "handed_off", bot_paused: true });
    await this.sheet.updateRow(lead.sheet_row, {
      Status: "Handed off", "Next action": `Salesperson to contact: ${reason}`, "Chat summary": summary,
    });
    await this.alertSales(
      `Please take over: ${lead.name || "Customer"} (+${lead.phone}). Reason: ${reason}. ${summary}`,
    );
  }

  async alertSales(text: string): Promise<void> {
    const number = this.settings.salesAlertNumber;
    if (!number) {
      console.log(`Sales alert (no number configured): ${text}`);
      return;
    }
    try {
      if (this.settings.templateHandoff) {
        await this.whatsapp.sendTemplate(number, this.settings.templateHandoff, this.settings.templateLang, [text]);
      } else {
        // Plain text only arrives if the salesperson messaged this number in the last 24 hours.
        await this.whatsapp.sendText(number, text);
      }
    } catch (error) {
      if (!(error instanceof WhatsAppError)) throw error;
      console.error(`Could not alert the salesperson: ${text} (${error.message})`);
    }
  }

  async mustGetLead(leadId: number): Promise<Lead> {
    const lead = await this.store.getLead(leadId);
    if (!lead) throw new Error(`Lead ${leadId} not found`);
    return lead;
  }

  // ---- follow-ups ---------------------------------------------------------------

  /** Nudge leads who never replied. Returns how many nudges were sent. */
  async runFollowups(now: Date = new Date()): Promise<number> {
    const hourInIndia = new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
    if (hourInIndia < QUIET_BEFORE_HOUR || hourInIndia >= QUIET_FROM_HOUR) return 0;
    const s = this.settings;
    let sent = 0;
    for (const lead of await this.store.leadsAwaitingReply()) {
      if (!lead.first_contact_at) continue;
      const hours = (now.getTime() - new Date(lead.first_contact_at).getTime()) / 3_600_000;
      const stage = lead.followups_sent;
      if (stage === 0 && hours >= s.nudge1Hours) {
        sent += await this.nudge(lead, s.templateNudge1, 1);
      } else if (stage === 1 && hours >= s.nudge2Hours) {
        sent += await this.nudge(lead, s.templateNudge2, 2);
      } else if (stage === 2 && hours >= s.nudge2Hours + 48) {
        await this.store.updateLead(lead.id, { status: "no_response" });
        await this.sheet.updateRow(lead.sheet_row, { Status: "No response" });
      }
    }
    return sent;
  }

  /** Send one follow-up template. A blank template name skips the send but still advances. */
  async nudge(lead: Lead, template: string, stage: number): Promise<number> {
    let delivered = 0;
    if (template) {
      try {
        await this.whatsapp.sendTemplate(
          lead.phone, template, this.settings.templateLang, templateParams(lead, this.settings.templateNudgeParams),
        );
      } catch (error) {
        if (!(error instanceof WhatsAppError)) throw error;
        console.error(`Follow-up ${stage} failed for lead ${lead.id}: ${error.message}`);
        return 0; // try again on the next run
      }
      await this.store.addMessage(lead.id, "out", `[Follow-up template '${template}' sent]`);
      await this.store.updateLead(lead.id, { last_outbound_at: nowIso() });
      await this.sheet.updateRow(lead.sheet_row, { Status: `Follow-up ${stage} sent` });
      delivered = 1;
    }
    await this.store.updateLead(lead.id, { followups_sent: stage });
    return delivered;
  }
}

function templateParams(lead: Lead, names: string[]): string[] {
  const defaults: Record<string, string> = { name: "there", interest: "our furniture" };
  const values = lead as unknown as Record<string, unknown>;
  return names.map((n) => String(values[n] || defaults[n] || "-"));
}
