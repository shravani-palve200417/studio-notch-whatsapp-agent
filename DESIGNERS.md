# Messages to interior designers

The bot keeps Studio Notch in touch with interior designers without anyone pressing
send. Studio Notch records things in one place; the bot notices and messages the
designers on WhatsApp.

## What the bot sends

| When | What the designer gets |
|---|---|
| A product is added to the `products` list | The product's photo, name and one-line description |
| A new catalogue is added to the `catalogues` list | The catalogue PDF |
| A date in the `festivals` list arrives | A greeting, that morning |
| A designer is added to the `designers` list | The current catalogue, as a first hello |

## Limits the bot keeps to

- Messages go out between 10:00 and 20:00 India time only.
- A designer gets at most **4 messages in a calendar month** and at most one a day.
  A festival greeting may go out the day after another message, but still counts
  towards the 4.
- A product is announced for 14 days after it is added. After that it is no longer news.
- A designer added today is not sent products added before today.
- Nobody gets the same product, catalogue or greeting twice.
- A designer who replies STOP gets one confirmation and nothing afterwards.

The numbers can be changed with the secrets `DESIGNER_MONTHLY_CAP`,
`DESIGNER_MIN_GAP_HOURS`, `PRODUCT_WINDOW_DAYS` and `DESIGNER_BATCH_SIZE`.

## When a designer replies

The bot does not chat with designers. It saves the message, sends it to the team on
WhatsApp (the number in `DESIGNER_ALERT_NUMBER`, or `SALES_ALERT_NUMBER` if that is
blank), and thanks the designer once a day with: "Thank you for your message. Our team
will get back to you shortly." A person from Studio Notch then replies from the
WhatsApp Business app or calls.

## One-time setup

1. **Tables.** In Supabase > SQL Editor, paste and run
   `supabase/migrations/20261205000000_designer_outreach.sql`. It adds five tables and a
   file folder called `showroom-media`.
2. **Templates.** Get the three designer templates in [TEMPLATES.md](TEMPLATES.md)
   (sections 5 to 7) approved, then add their names as secrets:
   `WA_TEMPLATE_DESIGNER_PRODUCT`, `WA_TEMPLATE_DESIGNER_CATALOGUE`,
   `WA_TEMPLATE_DESIGNER_FESTIVAL`. A blank name switches that message type off.
3. **Deploy** the `notch-bot` function again so it has the new code and secrets.
4. **Timer.** Run `supabase/setup/schedule_followups.sql` (it now holds both timers). If
   the lead reminder timer is already running, run only the `notch-bot-designers` part.

## Day to day: what Studio Notch records

Until the dashboard has screens for this, use Supabase > Table Editor.

### Designers (`designers`)

One row per designer. Only add designers who have agreed to hear from Studio Notch on
WhatsApp.

| Column | What to enter |
|---|---|
| `phone` | Digits only, with country code: `919876543210` |
| `name` | First name, as it should appear after "Hi" |
| `firm`, `city`, `notes` | Optional |

Leave the other columns alone. To stop messaging someone, set `opted_out` to true.

### Products (`products`)

1. Upload the photo: Supabase > Storage > `showroom-media` > Upload. JPG or PNG, under
   5 MB. Click the file > **Get URL** and copy it.
2. Add a row: `name`, `description` (one line, no full stop at the end, for example
   `A deep three-seater in Italian leather, in four colours`), and paste the link in
   `image_url`.

Designers hear about it within the hour, during sending hours. A product with no photo
link is not announced. To add a product without announcing it, set `announce` to false.

### Catalogue (`catalogues`)

Upload the PDF to `showroom-media` (under 100 MB; smaller opens faster on a phone), then
add a row with a `title` and the link in `file_url`. The newest row is the current
catalogue, and each designer receives it once.

### Festivals (`festivals`)

Add a row per festival with `name` (as it should read: `Diwali`, `Gudi Padwa`) and
`on_date`. Add the year's dates in one go; they change every year.

## Seeing what was sent

The `designer_messages` table holds every message out and every reply in, with the
designer, the kind (`product`, `catalogue`, `festival`, `reply`, `ack`) and the time.

## Things to know

- Meta charges for each of these messages (Marketing rate). 100 designers at 4 a month
  is 400 paid messages.
- Meta also limits how many marketing messages one person receives across all
  businesses, so a few sends may not be delivered. The bot tries those again next run.
- On Meta's test number, only the five numbers on the allowed list can receive anything.
- A phone number in `designers` is treated as a designer everywhere: if that person also
  fills an enquiry form, their WhatsApp replies go to the team and not to the sales chat.
