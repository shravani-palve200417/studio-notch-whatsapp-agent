# Connecting an Excel lead sheet (Power Automate)

Excel has no built-in script that can call the bot on a timer, so two Power Automate
flows do the job the Apps Script does for Google Sheets:

- **Flow A, sheet to bot:** every minute, find rows with an empty Status and send them
  to the bot.
- **Flow B, bot to sheet:** receive updates from the bot and write them into the row.

Power Automate's screens and action names change from time to time. If a label below
differs slightly from what you see, pick the closest match.

## Before you start

1. **The workbook must live in OneDrive for Business or SharePoint.** A file saved only
   on a PC cannot be reached by Power Automate.
2. **The leads must be an Excel Table.** Select the data, press Ctrl+T, tick "My table
   has headers", and name the table `Leads` (Table Design > Table Name).
3. **One column must identify each row uniquely.** Meta lead exports have an `id`
   column; use that. If there is none, add a column called `LeadKey` and make sure
   whatever fills the sheet puts a unique value in it. The steps below call this the
   key column.
4. **Add these columns to the table:** `Status`, `Interest`, `Budget`, `Timeline`,
   `Location`, `Chat summary`, `Next action`.
5. **A Power Automate Premium licence on one account.** Both flows use HTTP steps,
   which are premium connectors. If Studio Notch does not have it, see "Without
   Premium" at the end.

## Flow A: send new rows to the bot

Create > Scheduled cloud flow.

1. **Trigger: Recurrence.** Interval `1`, frequency `Minute`. Open the trigger's
   Settings, switch Concurrency control on and set the degree to `1`, so two runs never
   overlap.
2. **Excel Online (Business) > List rows present in a table.** Choose the location,
   workbook and the `Leads` table.
3. **Data Operation > Filter array.** From: the `value` output of step 2. Switch to
   advanced mode and enter:

   ```
   @and(empty(item()?['Status']), not(empty(item()?['phone_number'])))
   ```

   Replace `phone_number` with the header of your phone column.
4. **Control > Apply to each** over the output of Filter array. In its Settings, set
   concurrency to `1`. Inside it:
   1. **HTTP.** Method `POST`, URI `https://YOUR-PROJECT-REF.supabase.co/functions/v1/notch-bot/leads/new`, headers
      `Content-Type: application/json` and `X-Bot-Secret: <your BOT_SECRET>`, body:

      ```json
      {
        "row": "@{items('Apply_to_each')?['id']}",
        "phone": "@{items('Apply_to_each')?['phone_number']}",
        "name": "@{items('Apply_to_each')?['full_name']}",
        "interest": "@{items('Apply_to_each')?['interest']}",
        "source": "@{items('Apply_to_each')?['platform']}"
      }
      ```

      Replace the header names with your own. `row` must be the key column.
   2. **Excel Online (Business) > Update a row.** Same workbook and table. Key column:
      your key column. Key value: `@{items('Apply_to_each')?['id']}`. Status:
      `@{body('HTTP')?['status']}`.

If the bot is unreachable the HTTP step fails, Status stays empty, and the next run
tries again. The bot recognises a retried row and will not message the customer twice.

## Flow B: write the bot's updates into the sheet

Create > Instant cloud flow > "When an HTTP request is received".

1. **Trigger: When an HTTP request is received.** Who can trigger: Anyone. Request body
   JSON schema:

   ```json
   {
     "type": "object",
     "properties": {
       "secret": { "type": "string" },
       "row": { "type": "string" },
       "fields": { "type": "object" }
     }
   }
   ```

2. **Control > Condition.** `@{triggerBody()?['secret']}` is equal to your `BOT_SECRET`.
   Leave the "No" branch empty.
3. In the "Yes" branch, **Excel Online (Business) > Update a row.** Key column: your key
   column. Key value: `@{triggerBody()?['row']}`. Then fill each tracking column with
   the matching expression:

   | Column | Expression |
   |---|---|
   | Status | `@{triggerBody()?['fields']?['Status']}` |
   | Interest | `@{triggerBody()?['fields']?['Interest']}` |
   | Budget | `@{triggerBody()?['fields']?['Budget']}` |
   | Timeline | `@{triggerBody()?['fields']?['Timeline']}` |
   | Location | `@{triggerBody()?['fields']?['Location']}` |
   | Chat summary | `@{triggerBody()?['fields']?['Chat summary']}` |
   | Next action | `@{triggerBody()?['fields']?['Next action']}` |

   The bot sends only the columns that changed. Check on a test row that a column the
   bot did not send keeps its old value; if Power Automate blanks it instead, wrap each
   expression so it falls back to the current cell, using a "Get a row" step before the
   update.
4. Save the flow, copy the trigger's **HTTP POST URL**, and add it in Lovable's
   Secrets as `SHEET_WEBAPP_URL`. Treat this URL like a password: anyone who has it can
   call the flow. Redeploy the `notch-bot` function so it picks it up.

## Test

1. Add a row to the table with your own phone number and a unique key.
2. Within about a minute, Status should read `Contacted` and the template should
   arrive on your phone.
3. Reply on WhatsApp. Status should change to `Replied`, and the other columns fill in
   as the chat goes on.

If nothing happens, open the flow's run history: each run shows which step failed and
the bot's response.

## Without Premium

Two alternatives, both needing extra build work on the bot:

- **Read and write the workbook from the bot through Microsoft Graph.** No flows at
  all. It needs an app registration in Studio Notch's Microsoft 365 admin centre with
  permission to the file.
- **Take leads straight from Meta.** Meta can send each new lead to the bot the moment
  the form is submitted, which is faster than any sheet polling. The sheet then becomes
  a report the bot writes to, which still needs one of the two write paths above.
