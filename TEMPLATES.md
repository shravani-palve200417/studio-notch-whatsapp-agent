# WhatsApp message templates

WhatsApp only lets a business start a conversation, or write after 24 hours of silence,
with a template Meta has approved. The bot needs four for customer enquiries, and
three more for interior designers (section 5 onwards).

These are drafts. Studio Notch should approve the wording before you submit, and they
must be created under **Studio Notch's** WhatsApp Business account, because templates
do not carry over from a test account.

## Where to create them

business.facebook.com > WhatsApp Manager > Message templates > Create template. For each
one, enter the name, category, language and body below, and give the sample values when
asked. Approval usually takes from a few minutes to a day.

Language for all of them: **English (US)**, which matches `WA_TEMPLATE_LANG=en_US`. If you
pick plain "English", set `WA_TEMPLATE_LANG=en` instead.

Meta makes the final call on the category and may move a template to Marketing. That
changes its price, not how the bot works.

---

## 1. First message to a new enquiry

| | |
|---|---|
| Name | `enquiry_welcome` |
| Category | Marketing |
| Body | see below |
| Sample for {{1}} | Priya |
| Sample for {{2}} | dining sets |

```
Hi {{1}}, thank you for your enquiry with Studio Notch about {{2}}. I'm the showroom's assistant and can help with designs, questions and booking a showroom visit. What are you looking for?
```

Footer (optional): `Reply STOP to opt out`

Secrets:

```
WA_TEMPLATE_FIRST=enquiry_welcome
WA_TEMPLATE_FIRST_PARAMS=name,interest
```

If the form has no name, the bot fills in "there"; with no interest it fills in "our
furniture". If the lead sheet has no column describing what they asked about, drop
"about {{2}}" from the body and set `WA_TEMPLATE_FIRST_PARAMS=name`.

## 2. First reminder, after 24 hours without a reply

| | |
|---|---|
| Name | `enquiry_reminder_1` |
| Category | Marketing |
| Sample for {{1}} | Priya |

```
Hi {{1}}, just checking in from Studio Notch. Would you like help choosing a piece, or shall I arrange a showroom visit for you? Reply here whenever it suits you.
```

Footer (optional): `Reply STOP to opt out`

## 3. Second and last reminder, after 72 hours

| | |
|---|---|
| Name | `enquiry_reminder_2` |
| Category | Marketing |
| Sample for {{1}} | Priya |

```
Hi {{1}}, we'd still love to help with your furniture plans at Studio Notch. Our showroom in Tathawade, Pune is open for visits, and you can reply here any time to pick up where we left off.
```

Footer (optional): `Reply STOP to opt out`

Secrets for both reminders:

```
WA_TEMPLATE_NUDGE1=enquiry_reminder_1
WA_TEMPLATE_NUDGE2=enquiry_reminder_2
WA_TEMPLATE_NUDGE_PARAMS=name
```

After the second reminder the bot stops writing and marks the lead `No response`.

## 4. Alert to the salesperson

| | |
|---|---|
| Name | `sales_lead_alert` |
| Category | Utility |
| Sample for {{1}} | Please take over: Priya (+919876543210). Reason: wants a quote for an 8-seater dining set. |

```
Studio Notch lead update: {{1}}
```

Secret:

```
WA_TEMPLATE_HANDOFF=sales_lead_alert
```

Without this template, alerts only reach a salesperson who has messaged the bot's
number in the last 24 hours.

Meta sometimes rejects a body that is almost entirely one variable. If that happens,
use this body instead and keep the same setting:

```
Studio Notch lead update. A customer on WhatsApp needs your attention. Details: {{1}} Please open the lead sheet and contact them.
```

## 5. New product, to interior designers

| | |
|---|---|
| Name | `designer_new_product` |
| Category | Marketing |
| Header | Media > **Image** (upload any product photo as the sample) |
| Sample for {{1}} | Asha |
| Sample for {{2}} | Aria 3-seater sofa |
| Sample for {{3}} | A deep three-seater in Italian leather, in four colours |

```
Hi {{1}}, something new at Studio Notch that may suit your projects: {{2}}. {{3}}. Reply here if you'd like details or want to bring a client to see it.
```

Footer: `Reply STOP to opt out`

The bot fills the header with the product's own photo each time.

## 6. Catalogue, to interior designers

| | |
|---|---|
| Name | `designer_catalogue` |
| Category | Marketing |
| Header | Media > **Document** (upload any PDF as the sample) |
| Sample for {{1}} | Asha |

```
Hi {{1}}, here is the latest Studio Notch catalogue for your reference. Reply here if you'd like details on any piece or want to plan a showroom visit with a client.
```

Footer: `Reply STOP to opt out`

## 7. Festival greeting, to interior designers

| | |
|---|---|
| Name | `designer_festival` |
| Category | Marketing |
| Header | None |
| Sample for {{1}} | Asha |
| Sample for {{2}} | Diwali |

```
Hi {{1}}, warm wishes for {{2}} from all of us at Studio Notch. Thank you for your continued association with us.
```

Footer: `Reply STOP to opt out`

Secrets for the three designer templates:

```
WA_TEMPLATE_DESIGNER_PRODUCT=designer_new_product
WA_TEMPLATE_DESIGNER_CATALOGUE=designer_catalogue
WA_TEMPLATE_DESIGNER_FESTIVAL=designer_festival
```

A message type whose secret is left blank is simply not sent, so you can start with
one and add the others later. How these are used is in [DESIGNERS.md](DESIGNERS.md).

---

## Rules that get templates rejected

- A variable at the very start or very end of the body.
- Two variables next to each other with nothing between them.
- Sample values missing, or wording that doesn't match the category.
- Line breaks, tabs or long runs of spaces inside a variable's value. The bot strips
  these before sending.

## After approval

1. Add the names as Secrets in Lovable, using the setting names shown above.
2. Redeploy the `notch-bot` function so it picks them up.
3. Add a test row to the sheet with your own number and check the welcome arrives with
   the name and interest filled in.

## Cost

Meta charges for each Marketing and Utility template delivered. The bot's replies
inside the 24 hours after a customer's last message are free. Check current India rates
on Meta's WhatsApp pricing page before going live.
