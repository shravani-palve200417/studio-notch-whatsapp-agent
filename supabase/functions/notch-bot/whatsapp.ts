// WhatsApp Business Cloud API client, plus phone number and webhook helpers.

export class WhatsAppError extends Error {}

/** A photo or PDF shown at the top of a template. The link must be public: Meta downloads it. */
export interface TemplateHeader {
  type: "image" | "document";
  link: string;
  /** The file name the customer sees for a document. */
  filename?: string;
}

export interface WhatsApp {
  sendText(to: string, body: string): Promise<string>;
  sendTemplate(to: string, name: string, lang: string, params?: string[], header?: TemplateHeader): Promise<string>;
}

/**
 * Return an Indian mobile number as 91XXXXXXXXXX, or null if it isn't usable.
 * Numbers already carrying another country code (11 to 15 digits) are kept as they are.
 */
export function normalisePhone(raw: unknown): string | null {
  let digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.replace(/^0+/, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10 && "6789".includes(digits[0])) return "91" + digits;
  if (digits.length === 12 && digits.startsWith("91") && "6789".includes(digits[2])) return digits;
  if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith("91")) return digits;
  return null;
}

/** Compare two strings without leaking where they differ. */
export function sameText(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/** Check Meta's X-Hub-Signature-256 header against the raw request body. */
export async function validSignature(appSecret: string, body: Uint8Array, header: string | null): Promise<boolean> {
  if (!header || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, body as BufferSource));
  const expected = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return sameText(expected, header.slice("sha256=".length));
}

/** Template parameters may not contain newlines, tabs or runs of spaces. */
export function cleanParam(text: string, limit = 900): string {
  return text.replace(/\s+/g, " ").trim().slice(0, limit);
}

/** The "template" part of a WhatsApp send: optional photo or PDF header, then the body's {{1}}, {{2}}... */
export function templatePayload(
  name: string, lang: string, params: string[] = [], header?: TemplateHeader,
): Record<string, unknown> {
  const components: Record<string, unknown>[] = [];
  if (header) {
    const media: Record<string, string> = { link: header.link };
    if (header.type === "document" && header.filename) media.filename = header.filename;
    components.push({ type: "header", parameters: [{ type: header.type, [header.type]: media }] });
  }
  if (params.length) {
    components.push({ type: "body", parameters: params.map((p) => ({ type: "text", text: cleanParam(p) })) });
  }
  const template: Record<string, unknown> = { name, language: { code: lang } };
  if (components.length) template.components = components;
  return template;
}

export class WhatsAppClient implements WhatsApp {
  url: string;
  token: string;

  constructor(token: string, phoneNumberId: string, graphVersion: string) {
    this.url = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`;
    this.token = token;
  }

  async send(payload: Record<string, unknown>): Promise<string> {
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw new WhatsAppError(`Network error: ${error}`);
    }
    const text = await response.text();
    if (response.status >= 400) {
      console.error(`WhatsApp send failed ${response.status}: ${text}`);
      throw new WhatsAppError(`${response.status}: ${text.slice(0, 300)}`);
    }
    return JSON.parse(text).messages[0].id;
  }

  sendText(to: string, body: string): Promise<string> {
    return this.send({ to, type: "text", text: { body: body.slice(0, 4096), preview_url: false } });
  }

  sendTemplate(
    to: string, name: string, lang: string, params: string[] = [], header?: TemplateHeader,
  ): Promise<string> {
    return this.send({ to, type: "template", template: templatePayload(name, lang, params, header) });
  }
}

export interface InboundMessage {
  phone: string;
  text: string;
  wa_id: string | null;
  name: string;
}

/** Pull customer messages out of a webhook payload. Delivery receipts are ignored. */
// deno-lint-ignore no-explicit-any
export function extractMessages(payload: any): InboundMessage[] {
  const found: InboundMessage[] = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value ?? {};
      const names: Record<string, string> = {};
      for (const contact of value.contacts ?? []) {
        names[contact?.wa_id] = contact?.profile?.name ?? "";
      }
      for (const message of value.messages ?? []) {
        found.push({
          phone: message?.from ?? "",
          wa_id: message?.id ?? null,
          name: names[message?.from] ?? "",
          text: messageText(message ?? {}),
        });
      }
    }
  }
  return found;
}

// deno-lint-ignore no-explicit-any
function messageText(message: any): string {
  const kind = message.type;
  if (kind === "text") return message.text?.body ?? "";
  if (kind === "button") return message.button?.text ?? "";
  if (kind === "interactive") {
    const reply = message.interactive?.button_reply ?? message.interactive?.list_reply ?? {};
    return reply.title ?? "";
  }
  if (kind === "image") {
    return `[Customer sent a photo you cannot see] ${message.image?.caption ?? ""}`.trim();
  }
  if (kind === "audio") return "[Customer sent a voice note you cannot hear]";
  if (kind === "location") return "[Customer shared a location pin]";
  return `[Customer sent a ${kind || "message"} you cannot open]`;
}
