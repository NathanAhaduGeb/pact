// Sends one activity row to the recipient's phones. Called by the database
// (trigger push_on_activity, through pg_net) with the cron secret.
import { adminClient, hasCronSecret, json, serve } from '../_shared/core.ts';
import { pushActivity } from '../_shared/push.ts';

serve(async (req, body) => {
  if (!hasCronSecret(req)) return json({ error: 'Forbidden' }, 403);
  const id = typeof body.activity_id === 'string' ? body.activity_id : null;
  if (!id) return json({ error: 'activity_id is required' }, 400);
  await pushActivity(adminClient(), id);
  return json({ ok: true });
});
