// Runs every 15 minutes (see supabase/cron.sql):
//  1. creates today's and tomorrow's occurrences for everyone,
//  2. places card holds for anything staked that starts within 24 hours,
//  3. marks anything an hour past its end with no check-in as missed, and settles it,
//     and counts a check-in nobody confirmed within 24 hours as kept,
//  4. pays out captured money whose 24-hour mistake window has passed.
import { adminClient, json, serve } from '../_shared/core.ts';
import { autoConfirm, closeOverdue, placeUpcomingHolds, runPayouts } from '../_shared/money.ts';

serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ error: 'Forbidden' }, 403);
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
  await run('holds', () => placeUpcomingHolds(admin));
  await run('overdue', () => closeOverdue(admin));
  await run('confirm', () => autoConfirm(admin));
  await run('payouts', () => runPayouts(admin));
  return json(steps);
});
