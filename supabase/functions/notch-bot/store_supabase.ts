// The Store backed by Supabase tables (see supabase/migrations).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { Lead, LeadPatch, Message, Store } from "./store.ts";

const UNIQUE_VIOLATION = "23505";

// deno-lint-ignore no-explicit-any
function check<T>(result: { data: T; error: any }, what: string): T {
  if (result.error) {
    throw new Error(`Database error while ${what}: ${result.error.message ?? result.error}`);
  }
  return result.data;
}

export class SupabaseStore implements Store {
  db: SupabaseClient;

  constructor(db: SupabaseClient) {
    this.db = db;
  }

  async createLead(phone: string, fields: LeadPatch = {}): Promise<Lead> {
    const result = await this.db.from("leads").insert({ phone, ...fields }).select().single();
    if (result.error?.code === UNIQUE_VIOLATION) {
      const existing = await this.getLeadByPhone(phone);
      if (existing) return existing;
    }
    return check(result, "creating a lead") as Lead;
  }

  async getLead(id: number): Promise<Lead | null> {
    return check(await this.db.from("leads").select().eq("id", id).maybeSingle(), "reading a lead") as Lead | null;
  }

  async getLeadByPhone(phone: string): Promise<Lead | null> {
    return check(
      await this.db.from("leads").select().eq("phone", phone).maybeSingle(), "finding a lead by phone",
    ) as Lead | null;
  }

  async updateLead(id: number, fields: LeadPatch): Promise<void> {
    if (Object.keys(fields).length === 0) return;
    check(await this.db.from("leads").update(fields).eq("id", id), "updating a lead");
  }

  async leadsAwaitingReply(): Promise<Lead[]> {
    return check(
      await this.db.from("leads").select().eq("status", "contacted").eq("opted_out", false),
      "listing leads awaiting a reply",
    ) as Lead[];
  }

  async addMessage(
    leadId: number, direction: "in" | "out", body: string, waId: string | null = null,
  ): Promise<number | null> {
    const result = await this.db.from("messages")
      .insert({ lead_id: leadId, direction, body, wa_id: waId }).select("id").single();
    if (result.error?.code === UNIQUE_VIOLATION) return null;
    return (check(result, "saving a message") as { id: number }).id;
  }

  async seenMessage(waId: string): Promise<boolean> {
    const rows = check(
      await this.db.from("messages").select("id").eq("wa_id", waId).limit(1), "checking a message id",
    ) as unknown[];
    return rows.length > 0;
  }

  async getMessages(leadId: number, limit = 40): Promise<Message[]> {
    const rows = check(
      await this.db.from("messages").select().eq("lead_id", leadId)
        .order("id", { ascending: false }).limit(limit),
      "reading a chat",
    ) as Message[];
    return rows.reverse();
  }

  async claimReplyLock(leadId: number, seconds: number): Promise<boolean> {
    return check(
      await this.db.rpc("claim_reply_lock", { p_lead: leadId, p_seconds: seconds }), "claiming the reply lock",
    ) === true;
  }

  async releaseReplyLock(leadId: number): Promise<void> {
    check(
      await this.db.from("leads").update({ reply_lock_until: null }).eq("id", leadId), "releasing the reply lock",
    );
  }

  async getKnowledge(): Promise<string | null> {
    const row = check(
      await this.db.from("bot_knowledge").select("body").eq("key", "showroom").maybeSingle(),
      "reading showroom information",
    ) as { body: string } | null;
    return row?.body?.trim() ? row.body : null;
  }
}
