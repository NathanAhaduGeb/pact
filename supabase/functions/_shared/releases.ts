import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type Stripe from 'npm:stripe@23';

type Intents = Pick<Stripe['paymentIntents'], 'cancel' | 'retrieve'>;

// A timeout may mean Stripe already canceled the intent. Verify the remote
// state before retrying or telling anyone their hold was released.
export async function cancelHold(intents: Intents, id: string) {
  try {
    const intent = await intents.cancel(id, {}, { idempotencyKey: `release-${id}` });
    if (intent.status === 'canceled') return;
  } catch (error) {
    if ((await intents.retrieve(id)).status === 'canceled') return;
    throw error;
  }
  throw new Error('Stripe has not confirmed the hold release.');
}

// The database queues these in the transaction which resolves or replaces the
// run. A webhook may finish the same job first. The RPC only notifies once.
export async function processReleases(admin: SupabaseClient, stripe: Stripe, occurrenceIds?: string[]) {
  const query = admin.from('hold_releases').select('payment_intent_id').order('queued_at').limit(50);
  if (occurrenceIds) query.in('occurrence_id', occurrenceIds);
  const { data, error } = await query;
  if (error) throw error;
  for (const row of data ?? []) {
    const id = row.payment_intent_id;
    try {
      await cancelHold(stripe.paymentIntents, id);
      const { error: finishError } = await admin.rpc('finish_hold_release', { p_intent: id });
      if (finishError) throw finishError;
    } catch (err) {
      console.error('Hold release pending', id, err);
      // Put failed jobs behind other holds so one outage cannot starve later batches.
      await admin.from('hold_releases').update({ queued_at: new Date().toISOString() }).eq('payment_intent_id', id);
    }
  }
}
