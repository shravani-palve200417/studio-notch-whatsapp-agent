# Studio Notch WhatsApp bot

Messages every new enquiry on WhatsApp, answers questions with Claude, and brings in a
salesperson when needed. It runs on Lovable's backend (Supabase) as one Edge Function
named `notch-bot`.

```
Lead sheet --(every minute)--> POST /notch-bot/leads/new --> first template on WhatsApp
Customer replies --> Meta --> POST /notch-bot/webhook --> Claude --> reply on WhatsApp
Database timer --(every 30 min)--> POST /notch-bot/followups --> 24h and 72h reminders
```

## What is where

| Path | What it is |
|---|---|
| [LOVABLE.md](LOVABLE.md) | Step-by-step setup on Lovable and Supabase. Start here. |
| [TEMPLATES.md](TEMPLATES.md) | The WhatsApp templates to get approved by Meta |
| [DESIGNERS.md](DESIGNERS.md) | Messages to interior designers: new products, catalogue, festival greetings |
| [excel/README.md](excel/README.md) | Connecting the Excel lead sheet with Power Automate |
| `apps_script/Code.gs` | The same connection for a Google Sheet, if ever needed |
| `knowledge/studio_notch.md` | Showroom information the bot answers from |
| `supabase/functions/notch-bot/` | The bot's code |
| `supabase/migrations/` | Database tables and access rules |
| `supabase/setup/schedule_followups.sql` | The two timers: lead reminders and designer messages |
| `supabase/tests/` | Automated tests |
| `.env` | Your keys, kept on this computer only. Copy them into Lovable's Secrets. |

## The bot's code

All in `supabase/functions/notch-bot/`:

| File | Job |
|---|---|
| `index.ts` | Starts the function and connects the pieces |
| `router.ts` | The web addresses: `/webhook`, `/leads/new`, `/followups`, `/designers/run`, `/health` |
| `outreach.ts` | Interior designer messaging: what is due, limits, and designers' replies |
| `outreach_store_supabase.ts` | Reads and writes the designer tables |
| `bot.ts` | The workflow: first contact, replies, opt-out, handoff, reminders |
| `agent.ts` | Claude's instructions, its four tools and the call to Claude |
| `whatsapp.ts` | Sending and receiving through Meta |
| `sheet.ts` | Writing status back to the lead sheet |
| `store.ts`, `store_supabase.ts` | Reading and writing the database |
| `config.ts` | Settings, read from the function's secrets |
| `knowledge.ts` | Generated copy of `knowledge/studio_notch.md` |

## Running the tests

Needs Node 23.6 or newer. From this folder:

```powershell
node --test supabase/tests/
```

The tests use stand-ins for WhatsApp, the sheet, Claude and the database, so they send
nothing and cost nothing.

## After editing showroom information

```powershell
node supabase/scripts/build_knowledge.mjs
```

Then redeploy the function. Once the dashboard exists, showroom information can be
edited there instead, with no redeploy.

## Lead statuses written to the sheet

`Contacted`, `Duplicate`, `Invalid phone`, `Send failed`, `Replied`, `Qualified`,
`Showroom visit booked` or `Callback booked`, `Handed off`, `Follow-up 1 sent`,
`Follow-up 2 sent`, `No response`, `Opted out`.

## Trying it on a real phone

There is no local version any more. A live WhatsApp test needs the function deployed,
which is section 2 onwards of [LOVABLE.md](LOVABLE.md).
