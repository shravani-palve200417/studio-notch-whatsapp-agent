// Run with:  node --test supabase/tests/
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_SETTINGS, type Settings } from "../functions/notch-bot/config.ts";
import {
  type Catalogue, type Designer, DESIGNER_ACK, DESIGNER_OPT_OUT_REPLY, DesignerOutreach, type DesignerPatch,
  type Festival, indiaClock, type OutreachKind, type OutreachStore, type Product, type SentRecord,
} from "../functions/notch-bot/outreach.ts";
import { templatePayload, WhatsAppError } from "../functions/notch-bot/whatsapp.ts";

const TEAM = "919000000002";
// 4 December 2026, 12:00 in India
const NOON = new Date("2026-12-04T06:30:00Z");
const hoursBefore = (date: Date, hours: number) => new Date(date.getTime() - hours * 3_600_000).toISOString();

interface StoredMessage extends SentRecord {
  id: number;
  direction: string;
  body: string;
  status: string;
  wa_id: string | null;
}

class FakeOutreachStore implements OutreachStore {
  designers: Designer[] = [];
  products: Product[] = [];
  catalogues: Catalogue[] = [];
  festivals: Festival[] = [];
  messages: StoredMessage[] = [];
  now = NOON;
  nextId = 1;

  addDesigner(fields: Partial<Designer> = {}): Designer {
    const designer: Designer = {
      id: this.designers.length + 1, phone: `91980000000${this.designers.length + 1}`, name: "Asha", firm: "Asha Interiors",
      city: "Pune", opted_out: false, catalogue_sent_id: null, last_message_at: null, last_ack_at: null,
      created_at: hoursBefore(NOON, 24 * 60), ...fields,
    };
    this.designers.push(designer);
    return designer;
  }

  activeDesigners() {
    return Promise.resolve(this.designers.filter((d) => !d.opted_out));
  }
  getDesignerByPhone(phone: string) {
    return Promise.resolve(this.designers.find((d) => d.phone === phone) ?? null);
  }
  updateDesigner(id: number, fields: DesignerPatch) {
    Object.assign(this.designers.find((d) => d.id === id)!, fields);
    return Promise.resolve();
  }
  productsSince(sinceIso: string) {
    return Promise.resolve(this.products.filter((p) => p.created_at >= sinceIso));
  }
  currentCatalogue() {
    return Promise.resolve(this.catalogues.at(-1) ?? null);
  }
  festivalsOn(date: string) {
    return Promise.resolve(this.festivals.filter((f) => f.on_date === date));
  }
  sentSince(sinceIso: string) {
    return Promise.resolve(
      this.messages.filter((m) => m.direction === "out" && m.ref_id !== null && m.created_at >= sinceIso),
    );
  }
  claimSend(designerId: number, kind: OutreachKind, refId: number, body: string) {
    if (this.messages.some((m) => m.designer_id === designerId && m.kind === kind && m.ref_id === refId)) {
      return Promise.resolve(null);
    }
    const id = this.nextId++;
    this.messages.push({
      id, designer_id: designerId, direction: "out", kind, ref_id: refId, body, status: "sending", wa_id: null,
      created_at: this.now.toISOString(),
    });
    return Promise.resolve(id);
  }
  finishSend(messageId: number, sent: boolean, waId?: string) {
    if (sent) {
      Object.assign(this.messages.find((m) => m.id === messageId)!, { status: "sent", wa_id: waId ?? null });
    } else {
      this.messages = this.messages.filter((m) => m.id !== messageId);
    }
    return Promise.resolve();
  }
  logMessage(designerId: number, direction: "in" | "out", kind: string, body: string, waId: string | null = null) {
    if (waId && this.messages.some((m) => m.wa_id === waId)) return Promise.resolve(false);
    this.messages.push({
      id: this.nextId++, designer_id: designerId, direction, kind, ref_id: null, body, status: "sent", wa_id: waId,
      created_at: this.now.toISOString(),
    });
    return Promise.resolve(true);
  }
}

type Sent = { kind: "text" | "template"; to: string; name?: string; body?: string; params?: string[]; header?: unknown };

class FakeWhatsApp {
  sent: Sent[] = [];
  failFor = new Set<string>();
  count = 0;
  sendText(to: string, body: string) {
    if (this.failFor.has(to)) return Promise.reject(new WhatsAppError("boom"));
    this.sent.push({ kind: "text", to, body });
    return Promise.resolve(`wamid.out${++this.count}`);
  }
  sendTemplate(to: string, name: string, _lang: string, params: string[] = [], header?: unknown) {
    if (this.failFor.has(to)) return Promise.reject(new WhatsAppError("boom"));
    this.sent.push({ kind: "template", to, name, params, header });
    return Promise.resolve(`wamid.out${++this.count}`);
  }
}

function setup(overrides: Partial<Settings> = {}) {
  const settings: Settings = {
    ...DEFAULT_SETTINGS, templateDesignerProduct: "designer_new_product",
    templateDesignerCatalogue: "designer_catalogue", templateDesignerFestival: "designer_festival",
    designerAlertNumber: TEAM, templateHandoff: "", ...overrides,
  };
  const store = new FakeOutreachStore();
  const whatsapp = new FakeWhatsApp();
  const outreach = new DesignerOutreach(settings, store, whatsapp);
  const run = (now: Date) => {
    store.now = now;
    return outreach.run(now);
  };
  return { settings, store, whatsapp, outreach, run };
}

const product = (id: number, hoursAgo: number, fields: Partial<Product> = {}): Product => ({
  id, name: `Sofa ${id}`, description: "A deep three-seater in Italian leather", image_url: `https://cdn.example/p${id}.jpg`,
  created_at: hoursBefore(NOON, hoursAgo), ...fields,
});

test("india clock converts to local date and hour", () => {
  assert.deepEqual(indiaClock(new Date("2026-12-31T19:00:00Z")), { date: "2027-01-01", month: "2027-01", hour: 0 });
});

test("template payload puts the photo header before the body", () => {
  const payload = templatePayload("t", "en", ["Asha", "two\nlines"], { type: "image", link: "https://x/p.jpg" });
  assert.deepEqual(payload.components, [
    { type: "header", parameters: [{ type: "image", image: { link: "https://x/p.jpg" } }] },
    { type: "body", parameters: [{ type: "text", text: "Asha" }, { type: "text", text: "two lines" }] },
  ]);
  const pdf = templatePayload("t", "en", [], { type: "document", link: "https://x/c.pdf", filename: "Catalogue.pdf" });
  assert.deepEqual(pdf.components, [
    { type: "header", parameters: [{ type: "document", document: { link: "https://x/c.pdf", filename: "Catalogue.pdf" } }] },
  ]);
});

test("a new product is announced once to each designer, with its photo", async () => {
  const { store, whatsapp, run } = setup();
  const asha = store.addDesigner();
  store.addDesigner({ name: "" });
  store.products.push(product(1, 2));

  assert.equal(await run(NOON), 2);
  assert.deepEqual(whatsapp.sent[0], {
    kind: "template", to: asha.phone, name: "designer_new_product",
    params: ["Asha", "Sofa 1", "A deep three-seater in Italian leather"],
    header: { type: "image", link: "https://cdn.example/p1.jpg" },
  });
  assert.equal(whatsapp.sent[1].params![0], "there");
  assert.ok(store.messages.every((m) => m.status === "sent" && m.wa_id));
  assert.equal(asha.last_message_at, NOON.toISOString());

  assert.equal(await run(new Date(NOON.getTime() + 30 * 60_000)), 0);
  assert.equal(await run(new Date(NOON.getTime() + 25 * 3_600_000)), 0);
  assert.equal(whatsapp.sent.length, 2);
});

test("nothing is sent outside 10:00 to 20:00 India time", async () => {
  const { store, whatsapp, run } = setup();
  store.addDesigner();
  store.products.push(product(1, 2));
  assert.equal(await run(new Date("2026-12-04T03:00:00Z")), 0); // 08:30
  assert.equal(await run(new Date("2026-12-04T14:45:00Z")), 0); // 20:15
  assert.equal(whatsapp.sent.length, 0);
});

test("opted-out designers, quiet products, old products and products without a photo are skipped", async () => {
  const { store, whatsapp, run } = setup();
  store.addDesigner({ opted_out: true });
  const active = store.addDesigner();
  store.products.push(product(1, 24 * 20)); // older than the 14-day window
  store.products.push(product(2, 2, { image_url: "" }));
  assert.equal(await run(NOON), 0);

  store.products.push(product(3, 1));
  assert.equal(await run(NOON), 1);
  assert.equal(whatsapp.sent[0].to, active.phone);
  assert.deepEqual(whatsapp.sent[0].params!.slice(1, 2), ["Sofa 3"]);
});

test("a designer added after a product does not get the backlog, but does get the catalogue", async () => {
  const { store, whatsapp, run } = setup();
  store.products.push(product(1, 48));
  store.catalogues.push({ id: 7, title: "Studio Notch 2027", file_url: "https://cdn.example/cat.pdf" });
  const late = store.addDesigner({ created_at: hoursBefore(NOON, 1) });

  assert.equal(await run(NOON), 1);
  assert.deepEqual(whatsapp.sent[0], {
    kind: "template", to: late.phone, name: "designer_catalogue", params: ["Asha"],
    header: { type: "document", link: "https://cdn.example/cat.pdf", filename: "Studio Notch 2027.pdf" },
  });
  assert.equal(late.catalogue_sent_id, 7);
  assert.equal(await run(new Date(NOON.getTime() + 26 * 3_600_000)), 0);
});

test("one message per run, a day apart: products first, then a new catalogue", async () => {
  const { store, whatsapp, run } = setup();
  store.addDesigner({ catalogue_sent_id: 1 });
  store.products.push(product(1, 3), product(2, 2));
  store.catalogues.push({ id: 2, title: "", file_url: "https://cdn.example/cat2.pdf" });

  assert.equal(await run(NOON), 1);
  assert.equal(await run(new Date(NOON.getTime() + 2 * 3_600_000)), 0); // too soon
  assert.equal(await run(new Date(NOON.getTime() + 24 * 3_600_000)), 1);
  assert.equal(await run(new Date(NOON.getTime() + 48 * 3_600_000)), 1);
  assert.deepEqual(whatsapp.sent.map((s) => s.name), ["designer_new_product", "designer_new_product", "designer_catalogue"]);
  assert.deepEqual((whatsapp.sent[2].header as { filename: string }).filename, "Catalogue.pdf");
});

test("a festival greeting goes out on the day even right after another message, and only once", async () => {
  const { store, whatsapp, run } = setup();
  const asha = store.addDesigner();
  store.products.push(product(1, 2));
  store.festivals.push({ id: 5, name: "Diwali", on_date: "2026-12-04" }, { id: 6, name: "Holi", on_date: "2026-12-06" });

  assert.equal(await run(NOON), 1);
  assert.deepEqual(whatsapp.sent[0], {
    kind: "template", to: asha.phone, name: "designer_festival", params: ["Asha", "Diwali"], header: undefined,
  });
  // The product waits for the gap; the greeting is not repeated.
  assert.equal(await run(new Date(NOON.getTime() + 3_600_000)), 0);
  assert.equal(await run(new Date(NOON.getTime() + 24 * 3_600_000)), 1);
  assert.equal(whatsapp.sent[1].name, "designer_new_product");
});

test("the monthly limit holds back further messages, greetings included", async () => {
  const { store, whatsapp, run } = setup({ designerMonthlyCap: 2 });
  store.addDesigner();
  store.products.push(product(1, 3), product(2, 2), product(3, 1));
  assert.equal(await run(NOON), 1);
  assert.equal(await run(new Date(NOON.getTime() + 24 * 3_600_000)), 1);
  store.festivals.push({ id: 9, name: "Christmas", on_date: "2026-12-06" });
  assert.equal(await run(new Date(NOON.getTime() + 48 * 3_600_000)), 0);
  assert.equal(whatsapp.sent.length, 2);
});

test("a run stops at the batch size and the next run carries on", async () => {
  const { store, run } = setup({ designerBatchSize: 2 });
  for (let i = 0; i < 5; i++) store.addDesigner();
  store.products.push(product(1, 2));
  assert.equal(await run(NOON), 2);
  assert.equal(await run(new Date(NOON.getTime() + 30 * 60_000)), 2);
  assert.equal(await run(new Date(NOON.getTime() + 60 * 60_000)), 1);
  assert.equal(await run(new Date(NOON.getTime() + 90 * 60_000)), 0);
});

test("a failed send is not recorded and is tried again next run; others still go out", async () => {
  const { store, whatsapp, run } = setup();
  const first = store.addDesigner();
  store.addDesigner();
  store.products.push(product(1, 2));
  whatsapp.failFor.add(first.phone);

  assert.equal(await run(NOON), 1);
  assert.equal(store.messages.length, 1);
  assert.equal(first.last_message_at, null);

  whatsapp.failFor.clear();
  assert.equal(await run(new Date(NOON.getTime() + 30 * 60_000)), 1);
  assert.equal(whatsapp.sent.at(-1)!.to, first.phone);
});

test("a message type with no template name is left out", async () => {
  const { store, whatsapp, run } = setup({ templateDesignerProduct: "", templateDesignerFestival: "" });
  store.addDesigner({ catalogue_sent_id: 3 });
  store.products.push(product(1, 2));
  store.festivals.push({ id: 5, name: "Diwali", on_date: "2026-12-04" });
  store.catalogues.push({ id: 3, title: "C", file_url: "https://cdn.example/c.pdf" });
  assert.equal(await run(NOON), 0);
  assert.equal(whatsapp.sent.length, 0);
});

test("a designer's reply is saved, passed to the team and acknowledged once a day", async () => {
  const { store, whatsapp, outreach } = setup();
  const asha = store.addDesigner();

  assert.equal(await outreach.handleInbound("919111111111", "hi", "wamid.x", NOON), false);
  assert.equal(await outreach.handleInbound(asha.phone, "Do you have this in walnut?", "wamid.1", NOON), true);
  assert.equal(whatsapp.sent.length, 2);
  assert.equal(whatsapp.sent[0].to, TEAM);
  assert.match(whatsapp.sent[0].body!, /Asha, Asha Interiors \(\+91980000000\d\)\. "Do you have this in walnut\?"/);
  assert.deepEqual(whatsapp.sent[1], { kind: "text", to: asha.phone, body: DESIGNER_ACK });

  // Meta delivering the same message again changes nothing.
  assert.equal(await outreach.handleInbound(asha.phone, "Do you have this in walnut?", "wamid.1", NOON), true);
  assert.equal(whatsapp.sent.length, 2);

  // A second message the same day alerts the team but is not thanked again.
  const later = new Date(NOON.getTime() + 3_600_000);
  assert.equal(await outreach.handleInbound(asha.phone, "Also the price please", "wamid.2", later), true);
  assert.equal(whatsapp.sent.length, 3);
  assert.equal(whatsapp.sent[2].to, TEAM);
  assert.deepEqual(store.messages.map((m) => m.kind), ["reply", "ack", "reply"]);
});

test("STOP from a designer ends their messages", async () => {
  const { store, whatsapp, outreach, run } = setup();
  const asha = store.addDesigner();
  store.products.push(product(1, 2));

  assert.equal(await outreach.handleInbound(asha.phone, " Stop ", "wamid.1", NOON), true);
  assert.equal(asha.opted_out, true);
  assert.deepEqual(whatsapp.sent, [{ kind: "text", to: asha.phone, body: DESIGNER_OPT_OUT_REPLY }]);
  assert.equal(await run(NOON), 0);

  assert.equal(await outreach.handleInbound(asha.phone, "hello?", "wamid.2", NOON), true);
  assert.equal(whatsapp.sent.length, 1);
});

test("team alerts use the handoff template when one is set", async () => {
  const { store, whatsapp, outreach } = setup({ templateHandoff: "sales_alert", designerAlertNumber: "", salesAlertNumber: TEAM });
  const asha = store.addDesigner({ firm: "" });
  await outreach.handleInbound(asha.phone, "Call me", "wamid.1", NOON);
  assert.equal(whatsapp.sent[0].kind, "template");
  assert.equal(whatsapp.sent[0].to, TEAM);
  assert.equal(whatsapp.sent[0].name, "sales_alert");
  assert.match(whatsapp.sent[0].params![0], /^Designer replied: Asha \(\+/);
});
