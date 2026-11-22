-- Run once in the Supabase SQL editor after deploying the functions.
-- Replace the two placeholders first:
--   YOUR-PROJECT     your project ref (the part before .supabase.co)
--   YOUR-CRON-SECRET the same value you set with: supabase secrets set CRON_SECRET=...
create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('YOUR-CRON-SECRET', 'ldgr_cron_secret');

select cron.schedule(
  'ldgr-every-15-minutes',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR-PROJECT.supabase.co/functions/v1/cron',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ldgr_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
