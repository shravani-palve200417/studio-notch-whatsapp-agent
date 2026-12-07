-- Timers: follow-up reminders for leads, and messages to interior designers.
-- Run this once in the Supabase SQL Editor AFTER the function is deployed.
-- Replace the two placeholder values first:
--   YOUR-PROJECT-REF : the part of your Supabase URL before .supabase.co
--   YOUR-BOT-SECRET  : the same value as the BOT_SECRET function secret

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co/functions/v1/notch-bot', 'notch_bot_url');
select vault.create_secret('YOUR-BOT-SECRET', 'notch_bot_secret');

select cron.schedule(
  'notch-bot-followups',
  '*/30 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'notch_bot_url') || '/followups',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Bot-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'notch_bot_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- Interior designer messages (festival greetings, new products, catalogue): checked every
-- 30 minutes too. The bot itself only sends between 10:00 and 20:00 India time.
select cron.schedule(
  'notch-bot-designers',
  '10,40 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'notch_bot_url') || '/designers/run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Bot-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'notch_bot_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- If the two vault.create_secret lines fail because Vault is not available in your
-- project, skip them and run this version instead (the secret is then stored in the
-- job text, visible only to database admins):
--
-- select cron.schedule(
--   'notch-bot-followups',
--   '*/30 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/notch-bot/followups',
--     headers := jsonb_build_object('Content-Type', 'application/json', 'X-Bot-Secret', 'YOUR-BOT-SECRET'),
--     body := '{}'::jsonb
--   );
--   $$
-- );
-- select cron.schedule(
--   'notch-bot-designers',
--   '10,40 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/notch-bot/designers/run',
--     headers := jsonb_build_object('Content-Type', 'application/json', 'X-Bot-Secret', 'YOUR-BOT-SECRET'),
--     body := '{}'::jsonb
--   );
--   $$
-- );

-- To check it is registered:  select jobname, schedule, active from cron.job;
-- To see recent runs:          select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
-- To stop them:                select cron.unschedule('notch-bot-followups'); select cron.unschedule('notch-bot-designers');
