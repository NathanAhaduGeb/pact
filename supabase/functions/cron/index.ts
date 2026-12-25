// Runs every 5 minutes (see supabase/cron.sql):
//  1. creates today's and tomorrow's occurrences for everyone,
//  2. places card holds for anything staked that starts within 24 hours,
//  3. marks anything an hour past its end with no check-in as missed, and settles it,
//     and counts a check-in nobody confirmed within 24 hours as kept. Charges that didn't go through
//     are tried again,
//  4. sends "starts soon" and "time's up, check in" reminders,
//  5. once an hour, re-checks everyone's badge.
import { adminClient, hasCronSecret, json, serve, stripe } from '../_shared/core.ts';
import { autoConfirm, closeOverdue, placeUpcomingHolds, retryCharges } from '../_shared/money.ts';
import { processReleases } from '../_shared/releases.ts';
import { sendReminders } from '../_shared/push.ts';

serve(async (req) => {
  if (!hasCronSecret(req)) return json({ error: 'Forbidden' }, 403);
  const admin = adminClient();

  const steps: Record<string, string> = {};
  const run = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      steps[name] = 'ok';
    } catch (e) {
      console.error(name, e);
      steps[name] = 'failed';
    }
  };

  await run('days', async () => {
    const { error } = await admin.rpc('ensure_all_days');
    if (error) throw error;
  });
  await run('releases', () => processReleases(admin, stripe));
  await run('charges', () => retryCharges(admin));
  await run('holds', () => placeUpcomingHolds(admin));
  await run('overdue', () => closeOverdue(admin));
  await run('confirm', () => autoConfirm(admin));
  await run('reminders', () => sendReminders(admin));
  // Hourly: results slide out of the 30-day window, so badges can change with nothing new settled.
  if (new Date().getUTCMinutes() < 5) {
    await run('tiers', async () => {
      const { error } = await admin.rpc('refresh_all_tiers');
      if (error) throw error;
    });
  }
  return json(steps);
});
