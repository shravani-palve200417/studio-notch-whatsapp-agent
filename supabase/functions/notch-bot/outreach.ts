// Interior designer messaging: festival greetings, new products and the catalogue,
// sent by the bot on its own, plus what happens when a designer writes back.
import type { Settings } from "./config.ts";
import { type TemplateHeader, type WhatsApp, WhatsAppError } from "./whatsapp.ts";

export interface Designer {
  id: number;
  phone: string;
  name: string;
  firm: string;
  city: string;
  opted_out: boolean;
  catalogue_sent_id: number | null;
  last_message_at: string | null;
  last_ack_at: string | null;
  created_at: string;
}

export interface Product {
  id: number;
  name: string;
  description: string;
  image_url: string;
  created_at: string;
}

export interface Catalogue {
  id: number;
  title: string;
  file_url: string;
}

export interface Festival {
  id: number;
  name: string;
  on_date: string; // YYYY-MM-DD
}

export type OutreachKind = "product" | "catalogue" | "festival";

export interface SentRecord {
  designer_id: number;
  kind: string;
  ref_id: number | null;
  created_at: string;
}

export type DesignerPatch = Partial<Omit<Designer, "id" | "phone" | "created_at">>;

export interface OutreachStore {
  /** Designers who have not opted out. */
  activeDesigners(): Promise<Designer[]>;
  getDesignerByPhone(phone: string): Promise<Designer | null>;
  updateDesigner(id: number, fields: DesignerPatch): Promise<void>;
  /** Products added since the given time that are marked for announcing, oldest first. */
  productsSince(sinceIso: string): Promise<Product[]>;
  currentCatalogue(): Promise<Catalogue | null>;
  festivalsOn(date: string): Promise<Festival[]>;
  /** Product, catalogue and festival messages sent since the given time. */
  sentSince(sinceIso: string): Promise<SentRecord[]>;
  /** Reserve a message so two overlapping runs cannot both send it. Null if already reserved or sent. */
  claimSend(designerId: number, kind: OutreachKind, refId: number, body: string): Promise<number | null>;
  /** Mark a reserved message as sent, or drop the reservation so a later run retries. */
  finishSend(messageId: number, sent: boolean, waId?: string): Promise<void>;
  /** Store something a designer wrote, or an acknowledgement sent back. False if this message id is already stored. */
  logMessage(designerId: number, direction: "in" | "out", kind: string, body: string, waId?: string | null): Promise<boolean>;
}

const OPT_OUT_WORDS = new Set(["stop", "unsubscribe", "stop messages", "do not message", "dont message"]);
export const DESIGNER_ACK = "Thank you for your message. Our team will get back to you shortly.";
export const DESIGNER_OPT_OUT_REPLY = "You won't receive further updates from us. Thank you.";
const QUIET_BEFORE_HOUR = 10; // only between 10:00 and 20:00 India time
const QUIET_FROM_HOUR = 20;
const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const HOUR_MS = 3_600_000;

/** The date and hour in India for a moment in time. */
export function indiaClock(now: Date): { date: string; month: string; hour: number } {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const date = shifted.toISOString().slice(0, 10);
  return { date, month: date.slice(0, 7), hour: shifted.getUTCHours() };
}

interface Candidate {
  kind: OutreachKind;
  refId: number;
  template: string;
  params: string[];
  header?: TemplateHeader;
  summary: string;
}

export class DesignerOutreach {
  settings: Settings;
  store: OutreachStore;
  whatsapp: WhatsApp;

  constructor(settings: Settings, store: OutreachStore, whatsapp: WhatsApp) {
    this.settings = settings;
    this.store = store;
    this.whatsapp = whatsapp;
  }

  /**
   * Send whatever is due. Each designer gets at most one message per run, in this
   * order: today's festival greeting, the oldest new product they haven't seen, the
   * catalogue if theirs is out of date. Returns how many messages were sent.
   */
  async run(now: Date = new Date()): Promise<number> {
    const s = this.settings;
    const clock = indiaClock(now);
    if (clock.hour < QUIET_BEFORE_HOUR || clock.hour >= QUIET_FROM_HOUR) return 0;
    if (!s.templateDesignerProduct && !s.templateDesignerCatalogue && !s.templateDesignerFestival) return 0;

    const designers = await this.store.activeDesigners();
    if (designers.length === 0) return 0;

    const windowStart = new Date(now.getTime() - s.productWindowDays * 24 * HOUR_MS);
    const lookback = new Date(now.getTime() - 35 * 24 * HOUR_MS);
    const [festivals, products, catalogue, sent] = await Promise.all([
      s.templateDesignerFestival ? this.store.festivalsOn(clock.date) : Promise.resolve([]),
      s.templateDesignerProduct ? this.store.productsSince(windowStart.toISOString()) : Promise.resolve([]),
      s.templateDesignerCatalogue ? this.store.currentCatalogue() : Promise.resolve(null),
      this.store.sentSince(lookback.toISOString()),
    ]);

    const sentByDesigner = new Map<number, SentRecord[]>();
    for (const record of sent) {
      const list = sentByDesigner.get(record.designer_id) ?? [];
      list.push(record);
      sentByDesigner.set(record.designer_id, list);
    }

    let delivered = 0;
    for (const designer of designers) {
      if (delivered >= s.designerBatchSize) break; // the rest go out on the next run
      const history = sentByDesigner.get(designer.id) ?? [];
      const thisMonth = history.filter((r) => indiaClock(new Date(r.created_at)).month === clock.month).length;
      if (thisMonth >= s.designerMonthlyCap) continue;

      const already = new Set(history.map((r) => `${r.kind}:${r.ref_id}`));
      const lastAt = Math.max(0, ...history.map((r) => new Date(r.created_at).getTime()));
      const restedEnough = now.getTime() - lastAt >= s.designerMinGapHours * HOUR_MS;

      const candidate = this.pick(designer, { festivals, products, catalogue, already, restedEnough });
      if (candidate && await this.deliver(designer, candidate, now)) delivered += 1;
    }
    return delivered;
  }

  pick(
    designer: Designer,
    due: { festivals: Festival[]; products: Product[]; catalogue: Catalogue | null; already: Set<string>; restedEnough: boolean },
  ): Candidate | null {
    const s = this.settings;
    const name = designer.name || "there";

    // A greeting is only worth sending on the day, so it does not wait for the gap between messages.
    for (const festival of due.festivals) {
      if (due.already.has(`festival:${festival.id}`)) continue;
      return {
        kind: "festival", refId: festival.id, template: s.templateDesignerFestival,
        params: [name, festival.name], summary: `Festival greeting: ${festival.name}`,
      };
    }
    if (!due.restedEnough) return null;

    for (const product of due.products) {
      if (due.already.has(`product:${product.id}`)) continue;
      if (new Date(product.created_at) < new Date(designer.created_at)) continue; // no backlog for designers added later
      if (!product.image_url) {
        console.warn(`Product ${product.id} (${product.name}) has no photo link, so it is not announced`);
        continue;
      }
      return {
        kind: "product", refId: product.id, template: s.templateDesignerProduct,
        params: [name, product.name, product.description || "now at our showroom"],
        header: { type: "image", link: product.image_url },
        summary: `New product: ${product.name}`,
      };
    }

    const catalogue = due.catalogue;
    if (catalogue && designer.catalogue_sent_id !== catalogue.id && !due.already.has(`catalogue:${catalogue.id}`)) {
      return {
        kind: "catalogue", refId: catalogue.id, template: s.templateDesignerCatalogue,
        params: [name],
        header: { type: "document", link: catalogue.file_url, filename: `${catalogue.title || "Catalogue"}.pdf` },
        summary: `Catalogue: ${catalogue.title}`,
      };
    }
    return null;
  }

  async deliver(designer: Designer, candidate: Candidate, now: Date): Promise<boolean> {
    const messageId = await this.store.claimSend(
      designer.id, candidate.kind, candidate.refId, `[${candidate.summary}]`,
    );
    if (messageId === null) return false; // another run got there first
    let waId: string;
    try {
      waId = await this.whatsapp.sendTemplate(
        designer.phone, candidate.template, this.settings.templateLang, candidate.params, candidate.header,
      );
    } catch (error) {
      await this.store.finishSend(messageId, false);
      if (!(error instanceof WhatsAppError)) throw error;
      console.error(`${candidate.summary} failed for designer ${designer.id}: ${error.message}`);
      return false;
    }
    await this.store.finishSend(messageId, true, waId);
    const patch: DesignerPatch = { last_message_at: now.toISOString() };
    if (candidate.kind === "catalogue") patch.catalogue_sent_id = candidate.refId;
    await this.store.updateDesigner(designer.id, patch);
    return true;
  }

  /**
   * A message from a designer's number. Returns false if the number is not a designer,
   * so the caller treats it as a customer enquiry. The bot does not chat with designers:
   * it thanks them once a day and passes the message to the team.
   */
  async handleInbound(phone: string, text: string, waId: string | null, now: Date = new Date()): Promise<boolean> {
    if (!phone || !text) return false;
    const designer = await this.store.getDesignerByPhone(phone);
    if (!designer) return false;
    if (!await this.store.logMessage(designer.id, "in", "reply", text, waId)) return true; // redelivered
    if (designer.opted_out) return true;

    if (OPT_OUT_WORDS.has(text.trim().toLowerCase())) {
      await this.store.updateDesigner(designer.id, { opted_out: true });
      await this.say(designer, DESIGNER_OPT_OUT_REPLY);
      return true;
    }

    const label = [designer.name || "A designer", designer.firm].filter(Boolean).join(", ");
    await this.alertTeam(`Designer replied: ${label} (+${designer.phone}). "${text.slice(0, 500)}"`);

    const lastAck = designer.last_ack_at ? new Date(designer.last_ack_at).getTime() : 0;
    if (now.getTime() - lastAck >= 24 * HOUR_MS) {
      if (await this.say(designer, DESIGNER_ACK)) {
        await this.store.updateDesigner(designer.id, { last_ack_at: now.toISOString() });
      }
    }
    return true;
  }

  async say(designer: Designer, text: string): Promise<boolean> {
    try {
      await this.whatsapp.sendText(designer.phone, text);
    } catch (error) {
      if (!(error instanceof WhatsAppError)) throw error;
      console.error(`Could not reply to designer ${designer.id}: ${error.message}`);
      return false;
    }
    await this.store.logMessage(designer.id, "out", "ack", text);
    return true;
  }

  async alertTeam(text: string): Promise<void> {
    const number = this.settings.designerAlertNumber || this.settings.salesAlertNumber;
    if (!number) {
      console.log(`Designer alert (no number configured): ${text}`);
      return;
    }
    try {
      if (this.settings.templateHandoff) {
        await this.whatsapp.sendTemplate(number, this.settings.templateHandoff, this.settings.templateLang, [text]);
      } else {
        // Plain text only arrives if that person messaged this number in the last 24 hours.
        await this.whatsapp.sendText(number, text);
      }
    } catch (error) {
      if (!(error instanceof WhatsAppError)) throw error;
      console.error(`Could not alert the team: ${text} (${error.message})`);
    }
  }
}
