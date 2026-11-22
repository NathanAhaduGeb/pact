// Deletes the signed-in person's account (required by the App Store).
// Open holds are released first. Money already captured keeps its 24-hour window and payout.
import Stripe from 'npm:stripe@23';
import { adminClient, getProfile, HttpError, json, requireUser, serve, stripe } from '../_shared/core.ts';

serve(async (req, body) => {
  if (body.confirm !== true) throw new HttpError(400, 'Confirm first.');
  const admin = adminClient();
  const user = await requireUser(req, admin);
  const profile = await getProfile(admin, user.id);

  const { count } = await admin
    .from('stakes')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'captured')
    .in('transfer_status', ['pending', 'blocked'])
    .or(`payer.eq.${user.id},recipient_user.eq.${user.id}`);
  if ((count ?? 0) > 0) {
    throw new HttpError(409, 'You have money still settling. Try again in 24 hours.');
  }

  const { data: held } = await admin.from('stakes').select('id, payment_intent_id').eq('payer', user.id).eq('status', 'held');
  for (const s of held ?? []) {
    try {
      if (s.payment_intent_id) await stripe.paymentIntents.cancel(s.payment_intent_id);
    } catch (e) {
      if (!(e instanceof Stripe.errors.StripeError)) throw e;
    }
  }
  // Pots and duels with this person stop carrying money; the other person's commitment stays,
  // and their own holds on it are released.
  const { data: shared } = await admin.from('commitments').select('id').eq('stake_partner', user.id);
  const sharedIds = (shared ?? []).map((c: { id: string }) => c.id);
  if (sharedIds.length > 0) {
    const { data: occs } = await admin.from('occurrences').select('id').in('commitment_id', sharedIds).eq('status', 'open');
    const occIds = (occs ?? []).map((o: { id: string }) => o.id);
    if (occIds.length > 0) {
      const { data: otherHolds } = await admin.from('stakes').select('id, payment_intent_id').in('occurrence_id', occIds).eq('status', 'held');
      for (const s of otherHolds ?? []) {
        try {
          if (s.payment_intent_id) await stripe.paymentIntents.cancel(s.payment_intent_id);
        } catch (e) {
          if (!(e instanceof Stripe.errors.StripeError)) throw e;
        }
        await admin.from('stakes').update({ status: 'released' }).eq('id', s.id);
      }
    }
  }
  await admin
    .from('commitments')
    .update({ stake_kind: 'none', stake_cents: 0, stake_status: 'none', stake_partner: null })
    .eq('stake_partner', user.id);

  if (profile.stripe_customer_id) {
    try {
      await stripe.customers.del(profile.stripe_customer_id);
    } catch (e) {
      console.error('customer delete failed', e);
    }
  }
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) throw new HttpError(500, 'Couldn’t delete your account. Try again.');
  return json({ ok: true });
});
