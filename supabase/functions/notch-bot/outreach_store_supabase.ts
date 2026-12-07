// The designer messaging store backed by Supabase tables.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type {
  Catalogue, Designer, DesignerPatch, Festival, OutreachKind, OutreachStore, Product, SentRecord,
} from "./outreach.ts";

const UNIQUE_VIOLATION = "23505";

// deno-lint-ignore no-explicit-any
function check<T>(result: { data: T; error: any }, what: string): T {
  if (result.error) {
    throw new Error(`Database error while ${what}: ${result.error.message ?? result.error}`);
  }
  return result.data;
}

export class SupabaseOutreachStore implements OutreachStore {
  db: SupabaseClient;

  constructor(db: SupabaseClient) {
    this.db = db;
  }

  async activeDesigners(): Promise<Designer[]> {
    return check(
      await this.db.from("designers").select().eq("opted_out", false).order("id"), "listing designers",
    ) as Designer[];
  }

  async getDesignerByPhone(phone: string): Promise<Designer | null> {
    return check(
      await this.db.from("designers").select().eq("phone", phone).maybeSingle(), "finding a designer by phone",
    ) as Designer | null;
  }

  async updateDesigner(id: number, fields: DesignerPatch): Promise<void> {
    if (Object.keys(fields).length === 0) return;
    check(await this.db.from("designers").update(fields).eq("id", id), "updating a designer");
  }

  async productsSince(sinceIso: string): Promise<Product[]> {
    return check(
      await this.db.from("products").select().eq("announce", true).gte("created_at", sinceIso).order("id"),
      "listing new products",
    ) as Product[];
  }

  async currentCatalogue(): Promise<Catalogue | null> {
    const rows = check(
      await this.db.from("catalogues").select().order("id", { ascending: false }).limit(1), "reading the catalogue",
    ) as Catalogue[];
    return rows[0] ?? null;
  }

  async festivalsOn(date: string): Promise<Festival[]> {
    return check(
      await this.db.from("festivals").select().eq("on_date", date).order("id"), "reading festivals",
    ) as Festival[];
  }

  async sentSince(sinceIso: string): Promise<SentRecord[]> {
    return check(
      await this.db.from("designer_messages").select("designer_id, kind, ref_id, created_at")
        .eq("direction", "out").in("kind", ["product", "catalogue", "festival"]).gte("created_at", sinceIso),
      "reading sent designer messages",
    ) as SentRecord[];
  }

  async claimSend(designerId: number, kind: OutreachKind, refId: number, body: string): Promise<number | null> {
    const result = await this.db.from("designer_messages")
      .insert({ designer_id: designerId, direction: "out", kind, ref_id: refId, body, status: "sending" })
      .select("id").single();
    if (result.error?.code === UNIQUE_VIOLATION) return null;
    return (check(result, "reserving a designer message") as { id: number }).id;
  }

  async finishSend(messageId: number, sent: boolean, waId?: string): Promise<void> {
    if (sent) {
      check(
        await this.db.from("designer_messages").update({ status: "sent", wa_id: waId ?? null }).eq("id", messageId),
        "marking a designer message sent",
      );
    } else {
      check(await this.db.from("designer_messages").delete().eq("id", messageId), "dropping a failed designer message");
    }
  }

  async logMessage(
    designerId: number, direction: "in" | "out", kind: string, body: string, waId: string | null = null,
  ): Promise<boolean> {
    const result = await this.db.from("designer_messages")
      .insert({ designer_id: designerId, direction, kind, body, wa_id: waId });
    if (result.error?.code === UNIQUE_VIOLATION) return false;
    check(result, "saving a designer message");
    return true;
  }
}
