# Running the bot on Lovable

Lovable hosts the screens. Its backend is Supabase, and the bot runs there as one Edge
Function named `notch-bot`. Everything for it is in the `supabase` folder:

| Path | What it is |
|---|---|
| `supabase/functions/notch-bot/` | The bot: webhook, new-lead endpoint, reminders |
| `supabase/migrations/20261204000000_notch_bot.sql` | The tables and access rules |
| `supabase/setup/schedule_followups.sql` | The 30-minute reminder timer |
| `supabase/config.toml` | Lets Meta and the sheet call the function without a Supabase login |
| `supabase/tests/` | Automated tests (not deployed) |

Lovable and Supabase screens change, so treat button names as approximate.

## 1. Create the Lovable project and its backend

1. Create a new project in Lovable (or open the one you want to use).
2. Turn on its backend: either Lovable Cloud, or connect your own Supabase project
   under Integrations.

Use a backend that has no `leads`, `messages` or `staff` tables yet. The setup creates
tables with those names.

## 2. Put the `supabase` folder into the project

1. In Lovable, connect the project to GitHub. Lovable creates a repository.
2. Clone that repository to your computer.
3. Copy this project's `supabase` folder into it. If the repository already has
   `supabase/config.toml`, keep that file and add only the `[functions.notch-bot]`
   block from ours.
4. Commit and push.

Pushing does not deploy anything. Lovable only applies database changes and deploys
functions when asked, so send this in the Lovable chat:

> Apply the migration file supabase/migrations/20261204000000_notch_bot.sql to the
> database exactly as written, then deploy the edge function notch-bot exactly as it is
> in the repository, with JWT verification off as set in supabase/config.toml. Do not
> rewrite or restructure any of these files.

If you connected your own Supabase project, you can do the same two things yourself:
paste the migration file into Supabase > SQL Editor and run it, then deploy with the
Supabase CLI (`supabase functions deploy notch-bot`).

## 3. Add the secrets

In Lovable: Settings > Secrets (Lovable Cloud), or in Supabase: Edge Functions >
Secrets (your own project). Copy the values from your `.env` file. Never paste them
into a chat.

Required:

| Secret | Value |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API key |
| `WA_TOKEN` | The **permanent** WhatsApp token (System User), not the temporary one |
| `WA_PHONE_NUMBER_ID` | From Meta > WhatsApp > API Setup |
| `WA_APP_SECRET` | From Meta > App settings > Basic |
| `WA_VERIFY_TOKEN` | The phrase you also type into Meta's webhook form |
| `BOT_SECRET` | The secret the sheet and the reminder timer send |

Optional, same meaning as before: `SALES_ALERT_NUMBER`, `GRAPH_VERSION`,
`WA_TEMPLATE_LANG`, `WA_TEMPLATE_FIRST`, `WA_TEMPLATE_FIRST_PARAMS`,
`WA_TEMPLATE_NUDGE1`, `WA_TEMPLATE_NUDGE2`, `WA_TEMPLATE_NUDGE_PARAMS`,
`WA_TEMPLATE_HANDOFF`, `SHEET_WEBAPP_URL`, `CLAUDE_MODEL`, `CLAUDE_EFFORT`,
`NUDGE1_HOURS`, `NUDGE2_HOURS`.

`WA_APP_SECRET` is now mandatory. Without it the function refuses every webhook,
because it could not tell Meta's messages from a stranger's.

Redeploy the function after changing secrets if it does not pick them up.

## 4. Check it is alive

Your function's address is:

```
https://YOUR-PROJECT-REF.supabase.co/functions/v1/notch-bot
```

Open `…/notch-bot/health` in a browser. It should show `{"ok":true}`.

For a full check that also tests the database and lists any missing secrets by name,
run this in PowerShell with your own address and bot secret:

```powershell
Invoke-RestMethod "https://YOUR-PROJECT-REF.supabase.co/functions/v1/notch-bot/health" -Headers @{ "X-Bot-Secret" = "YOUR-BOT-SECRET" }
```

You want `database: ok` and an empty `missing_secrets`.

## 5. Start the reminder timer

Open `supabase/setup/schedule_followups.sql`, replace `YOUR-PROJECT-REF` and
`YOUR-BOT-SECRET`, and run it once in the SQL editor (Lovable Cloud: Database > Manage >
SQL editor). It calls the bot every 30 minutes. The bot itself only sends reminders
between 10 AM and 8 PM India time.

## 6. Point Meta and the sheet at the new address

- **Meta:** WhatsApp > Step 2. Production setup > Configure Webhooks. Callback URL
  `https://YOUR-PROJECT-REF.supabase.co/functions/v1/notch-bot/webhook`, the verify
  token, then Verify and save. Keep the `messages` field subscribed.
- **Excel flow:** change the HTTP step's address to `…/notch-bot/leads/new`. The
  `X-Bot-Secret` header and the body are described in `excel/README.md`.

## 7. Test on the test number

1. Send "Hi" to the bot's number. You should get a reply within a few seconds.
2. Send three short messages quickly. You should get one or two replies that cover all
   three, never a missed message.
3. Ask something it cannot know, such as a price. The salesperson's number should get
   the "Customer waiting on an answer" alert.
4. Reply STOP. You should get one confirmation and nothing after it.
5. Add a row to the lead sheet with your own number (a number the bot has not seen).
   The first template should arrive and the row's Status should become "Contacted".

If a step fails, open the function's logs (Lovable: the backend's Edge Functions view;
Supabase: Edge Functions > notch-bot > Logs). `WhatsApp send failed 401` means the
token is wrong or expired.

## 8. The sales dashboard

The tables are ready for a dashboard, and only people listed in the `staff` table can
see anything. After the bot works, send this in the Lovable chat:

> Build a dashboard for the sales team using the existing tables leads, messages and
> bot_knowledge. Do not change the database schema, its policies or the notch-bot edge
> function. Require email login. Pages: (1) Leads: a table with name, phone, interest,
> source, status, budget, timeline, location and last message time, searchable and
> filterable by status, updating live. (2) Lead detail: the full chat from messages as
> a WhatsApp-style thread (direction "in" is the customer, "out" is the bot), the
> lead's details and summary, and a switch bound to leads.bot_paused labelled "Bot
> paused (salesperson has taken over)". (3) Showroom information: a text editor that
> saves to bot_knowledge in the row with key "showroom" (insert it if missing). Users
> who are not in the staff table should see a "no access" message.

Then let each salesperson sign up, and add them in the SQL editor:

```sql
insert into public.staff (user_id, name)
select id, 'Their name' from auth.users where email = 'their@email.com';
```

The dashboard can pause the bot for a chat, but it cannot send WhatsApp messages. A
salesperson who takes over calls the customer or uses the showroom's own phone.

## Updating showroom information

Two ways:

- **From the dashboard:** edit the Showroom information page. The bot picks it up
  within five minutes. This copy wins once it exists.
- **From the files:** edit `knowledge/studio_notch.md`, then run this in the project
  folder and redeploy the function:

```powershell
node supabase/scripts/build_knowledge.mjs
```

## How it differs from the first version tested on WhatsApp

The first version was a Python program run on a computer. It has been removed. This
one behaves the same, except:

- **One reply at a time per customer** is enforced in the database, because each
  message starts a separate function run.
- **A message sent while a reply was being written** is always answered. The first
  version could skip it.
- **Reminders** are triggered by a database timer instead of a loop inside the program.
- **Webhooks without a valid Meta signature are always refused.**
- **Showroom information** can be edited from the dashboard without redeploying.

## What has been tested

- 37 automated tests of the bot's logic pass (`node --test supabase/tests/`).
- The function was run end to end against stand-ins for Supabase, Meta and Anthropic,
  using the real Supabase and Claude libraries, and the code passes a strict type check.
- Both SQL files pass the Postgres syntax checker.

Not yet done, because it needs your accounts: running the SQL on a real Supabase
database, deploying the function, and a live WhatsApp conversation through it. Section
7 is that test.
