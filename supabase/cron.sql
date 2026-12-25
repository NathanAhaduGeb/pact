-- Run once in the Supabase SQL editor after deploying the functions.
-- Replace the two placeholders first:
--   YOUR-PROJECT     your project ref (the part before .supabase.co)
--   YOUR-CRON-SECRET the same value you set with: supabase secrets set CRON_SECRET=...
create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('YOUR-CRON-SECRET', 'pact_cron_secret');
-- Used by the push_on_activity trigger to reach the push function.
select vault.create_secret('https://YOUR-PROJECT.supabase.co/functions/v1', 'pact_functions_url');

-- Every 5 minutes: new days, card holds, overdue check-ins, reminders and badges.
select cron.schedule(
  'pact-every-5-minutes',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'pact_functions_url') || '/cron',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'pact_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
