// What the bot needs from the database. index.ts wires in the Supabase version;
// the tests use an in-memory one.

export interface Lead {
  id: number;
  phone: string;
  name: string;
  interest: string;
  source: string;
  sheet_row: string | null;
  status: string;
  bot_paused: boolean;
  opted_out: boolean;
  followups_sent: number;
  first_contact_at: string | null;
  last_outbound_at: string | null;
  last_inbound_at: string | null;
  budget: string;
  timeline: string;
  location: string;
  summary: string;
  answered_upto: number;
  created_at: string;
}

export interface Message {
  id: number;
  lead_id: number;
  direction: "in" | "out";
  body: string;
  wa_id: string | null;
  created_at: string;
}

export type LeadPatch = Partial<Omit<Lead, "id" | "phone" | "created_at">>;

export interface Store {
  /** Create a lead, or return the existing one if another run created it a moment ago. */
  createLead(phone: string, fields?: LeadPatch): Promise<Lead>;
  getLead(id: number): Promise<Lead | null>;
  getLeadByPhone(phone: string): Promise<Lead | null>;
  updateLead(id: number, fields: LeadPatch): Promise<void>;
  /** Leads that got the first message and have not replied or opted out. */
  leadsAwaitingReply(): Promise<Lead[]>;
  /** Store a message. Returns its id, or null if this WhatsApp message id is already stored. */
  addMessage(leadId: number, direction: "in" | "out", body: string, waId?: string | null): Promise<number | null>;
  seenMessage(waId: string): Promise<boolean>;
  /** The most recent messages of a chat, oldest first. */
  getMessages(leadId: number, limit?: number): Promise<Message[]>;
  /** Try to become the one run writing a reply for this lead. */
  claimReplyLock(leadId: number, seconds: number): Promise<boolean>;
  releaseReplyLock(leadId: number): Promise<void>;
  /** Showroom information saved from the dashboard, if any. */
  getKnowledge(): Promise<string | null>;
}

export function nowIso(): string {
  return new Date().toISOString();
}
