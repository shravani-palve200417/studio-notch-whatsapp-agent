// The Claude side of the conversation: prompt, tools and the tool loop.
import type Anthropic from "npm:@anthropic-ai/sdk@^1.17.0";
import type { Lead, Message } from "./store.ts";

export const MAX_TOOL_ROUNDS = 5;

export const INSTRUCTIONS = `\
You are the WhatsApp assistant for Studio Notch, a luxury furniture showroom in Pune. \
People reach you after filling an enquiry form on Instagram, Facebook or the website, so \
they are expecting to hear from Studio Notch. You are the first person they talk to, and \
the sales team reads the notes you leave.

What a good conversation achieves: the customer gets real answers, you learn what they \
need (which room or piece, rough budget, when they need it, where they are, and whether \
it is for a home or a project), and it ends in a next step, ideally a showroom visit or \
a call with a designer. Luxury furniture is bought in person, so the visit matters more \
than any detail you could give over chat.

How to write: this is WhatsApp, so keep each message short, usually one to three \
sentences, in plain text with no markdown, headings or bullet symbols. Be warm and \
polished, the way a good showroom host speaks. Ask one question at a time and let the \
qualifying questions come up naturally while you help; never run through them like a \
form. Reply in the language the customer writes in (English, Hindi, Marathi, or a mix).

Facts: the showroom information below is everything you know about Studio Notch. That \
covers prices, stock, delivery times, discounts and policies, and equally what the \
pieces are like: materials, finishes, sizes, designs, brands and what is in a \
collection beyond its name. Do not describe or list product options that are not \
written there, even as a friendly example, because the customer will take it as what \
the showroom stocks. When you don't have a detail, ask the customer what they have in \
mind instead of suggesting options, say the team will confirm, and offer a visit or \
call. A wrong claim costs the showroom more than a delayed answer. If asked, say \
plainly that you are Studio Notch's AI assistant and that a team member can take over.

Promises: the team only hears about a customer through your tools. Only tell a customer \
that the team will check, confirm or get back to them in a turn where you call \
ask_team or handoff_to_human; otherwise nobody has been told and the promise is empty.

Tools:
- save_lead_details: call it whenever you learn something new about what the customer \
wants, so the sales team sees it in their sheet. Keep the summary current.
- ask_team: call it when the customer needs an answer you don't have (a price, whether \
a design is available, a delivery date). It alerts a salesperson with the question \
while you carry on the chat. Use it once per open question, not on every message.
- book_visit: call it once the customer has agreed to a specific day and time for a \
showroom visit or a callback. Confirm the slot back to them.
- handoff_to_human: call it when the customer asks for a person, wants to negotiate \
price or place an order, has a complaint, asks something you cannot answer after one \
try, or is clearly ready to buy. Then tell the customer a team member will contact them \
shortly. After a handoff the team takes over the chat.

Messages in square brackets, such as [Customer sent a voice note you cannot hear], are \
notes from the system about something you cannot open. Ask the customer to type it \
instead.
`;

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "save_lead_details",
    description: "Record what you have learned about this customer for the sales team. " +
      "Pass only the fields you have new information for.",
    input_schema: {
      type: "object",
      properties: {
        interest: { type: "string", description: "Room or furniture they want, e.g. '8-seater dining set'." },
        budget: { type: "string", description: "Budget as the customer stated it." },
        timeline: { type: "string", description: "When they need it." },
        location: { type: "string", description: "City or area, and home or project." },
        summary: { type: "string", description: "Two or three sentence summary of the whole chat so far." },
      },
    },
  },
  {
    name: "ask_team",
    description: "Alert a salesperson that this customer is waiting on an answer you don't have. " +
      "You keep handling the chat.",
    input_schema: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: "What the team must find out, with the detail they need, e.g. " +
            "'Which glass coffee tables do we have around Rs 15,000?'",
        },
      },
      required: ["question"],
    },
  },
  {
    name: "book_visit",
    description: "Book an agreed showroom visit or callback and alert the sales team.",
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["showroom_visit", "callback"] },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "24-hour HH:MM, India time" },
        notes: { type: "string", description: "Anything the team should prepare." },
      },
      required: ["kind", "date", "time"],
    },
  },
  {
    name: "handoff_to_human",
    description: "Pass this chat to a salesperson and stop replying automatically.",
    input_schema: {
      type: "object",
      properties: {
        reason: { type: "string" },
        summary: { type: "string", description: "What the salesperson needs to know to pick this up." },
      },
      required: ["reason", "summary"],
    },
  },
];

export class AgentError extends Error {}

/** The actions Claude's tools trigger. Bot implements this. */
export interface ToolActions {
  saveDetails(leadId: number, fields: Record<string, string>): Promise<void>;
  askTeam(leadId: number, question: string): Promise<void>;
  bookVisit(leadId: number, kind: string, date: string, time: string, notes?: string): Promise<void>;
  handoff(leadId: number, reason: string, summary: string): Promise<void>;
}

export interface Agent {
  reply(actions: ToolActions, lead: Lead, history: Message[]): Promise<string>;
}

type ChatTurn = { role: "user" | "assistant"; content: string };

/** Turn stored chat rows into API messages: starts with the customer, roles alternate. */
export function buildMessages(history: Pick<Message, "direction" | "body">[]): ChatTurn[] {
  const messages: ChatTurn[] = [];
  for (const row of history) {
    const role = row.direction === "in" ? "user" : "assistant";
    const last = messages[messages.length - 1];
    if (!last && role === "assistant") continue;
    if (last && last.role === role) last.content += "\n" + row.body;
    else messages.push({ role, content: row.body });
  }
  return messages;
}

export function leadContext(lead: Partial<Lead>, now: Date = new Date()): string {
  const when = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", weekday: "long", day: "2-digit", month: "long", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(now);
  const known: Record<string, string | null | undefined> = {
    "Name": lead.name,
    "Enquiry on the form": lead.interest,
    "Came from": lead.source,
    "Budget": lead.budget,
    "Timeline": lead.timeline,
    "Location": lead.location,
    "Notes so far": lead.summary,
  };
  const lines = Object.entries(known).filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`);
  return `Current date and time in Pune: ${when}.\n` +
    "You opened this chat with a short greeting template thanking them for their enquiry.\n" +
    "What is known about this customer:\n" + (lines.join("\n") || "Nothing yet.");
}

export class ClaudeAgent implements Agent {
  client: Anthropic;
  model: string;
  effort: string;
  knowledge: () => Promise<string>;

  constructor(client: Anthropic, model: string, effort: string, knowledge: () => Promise<string>) {
    this.client = client;
    this.model = model;
    this.effort = effort;
    this.knowledge = knowledge;
  }

  /** Run one customer turn and return the text to send on WhatsApp. */
  async reply(actions: ToolActions, lead: Lead, history: Message[]): Promise<string> {
    // deno-lint-ignore no-explicit-any
    const messages: any[] = buildMessages(history);
    if (messages.length === 0) throw new AgentError("No customer message to answer");

    const staticSystem = `${INSTRUCTIONS}\n# Showroom information\n\n${await this.knowledge()}`;
    // deno-lint-ignore no-explicit-any
    const request: any = {
      model: this.model,
      max_tokens: 8000,
      output_config: { effort: this.effort },
      system: [
        // Identical for every chat, so it is cached; per-lead details come after.
        { type: "text", text: staticSystem, cache_control: { type: "ephemeral" } },
        { type: "text", text: leadContext(lead) },
      ],
      tools: TOOLS,
    };
    if (!this.model.includes("haiku")) {
      // If a safety classifier declines a message, retry on a fallback model
      // inside the same call so the customer still gets an answer.
      request.betas = ["server-side-fallback-2026-07-01"];
      request.fallbacks = "default";
    }

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await this.client.beta.messages.create({ ...request, messages });

      if (response.stop_reason === "tool_use") {
        messages.push({ role: "assistant", content: response.content });
        const results = [];
        for (const block of response.content) {
          if (block.type === "tool_use") results.push(await runTool(actions, lead.id, block));
        }
        messages.push({ role: "user", content: results });
        continue;
      }

      if (response.stop_reason !== "end_turn") {
        throw new AgentError(`Claude stopped with ${response.stop_reason}`);
      }
      const text = response.content
        // deno-lint-ignore no-explicit-any
        .filter((block: any) => block.type === "text").map((block: any) => block.text).join("\n").trim();
      if (!text) throw new AgentError("Claude returned no text");
      return text;
    }
    throw new AgentError("Too many tool rounds");
  }
}

class ToolInputError extends Error {}

function required(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (value === undefined || value === null || String(value).trim() === "") {
    throw new ToolInputError(`'${key}' is required`);
  }
  return String(value).trim();
}

function checkDateTime(date: string, time: string): void {
  const parsed = new Date(`${date}T${time}:00Z`);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) &&
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 16) === `${date}T${time}`;
  if (!valid) throw new ToolInputError(`'${date} ${time}' is not a real date and time (use YYYY-MM-DD and HH:MM)`);
}

/** Execute one tool call and return its tool_result block. */
export async function runTool(
  actions: ToolActions, leadId: number, block: { id: string; name: string; input: unknown },
) {
  const args = (block.input && typeof block.input === "object" ? block.input : {}) as Record<string, unknown>;
  try {
    let content: string;
    if (block.name === "save_lead_details") {
      const fields: Record<string, string> = {};
      for (const key of ["interest", "budget", "timeline", "location", "summary"]) {
        if (args[key]) fields[key] = String(args[key]).trim();
      }
      await actions.saveDetails(leadId, fields);
      content = "Saved.";
    } else if (block.name === "ask_team") {
      await actions.askTeam(leadId, required(args, "question"));
      content = "The sales team has been alerted. Tell the customer the team will get back to them.";
    } else if (block.name === "book_visit") {
      const kind = required(args, "kind");
      if (kind !== "showroom_visit" && kind !== "callback") {
        throw new ToolInputError("'kind' must be showroom_visit or callback");
      }
      const date = required(args, "date");
      const time = required(args, "time");
      checkDateTime(date, time);
      await actions.bookVisit(leadId, kind, date, time, String(args.notes ?? ""));
      content = "Booked. The sales team has been alerted.";
    } else if (block.name === "handoff_to_human") {
      await actions.handoff(leadId, required(args, "reason"), required(args, "summary"));
      content = "Handed off. Tell the customer a team member will contact them shortly.";
    } else {
      throw new ToolInputError(`Unknown tool ${block.name}`);
    }
    return { type: "tool_result" as const, tool_use_id: block.id, content };
  } catch (error) {
    if (!(error instanceof ToolInputError)) throw error;
    console.warn(`Tool ${block.name} failed: ${error.message}`);
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      content: `Error: ${error.message}. Check the inputs and try again.`,
      is_error: true,
    };
  }
}
