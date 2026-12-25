// Deletes the signed-in person's account (required by the App Store).
// Open holds are released first. A charge that can still be corrected (its 24-hour window) blocks
// deletion until the window closes, so a refund is never lost with the account.
import { cancelHold } from '../_shared/releases.ts';
import { addActivity, adminClient, getProfile, HttpError, json, requireUser, serve, stripe } from '../_shared/core.ts';

serve(async (req, body) => {
  if (body.confirm !== true) throw new HttpError(400, 'Confirm first.');
  const admin = adminClient();
  const user = await requireUser(req, admin);
  const profile = await getProfile(admin, user.id);

  const { count, error: chargeError } = await admin
    .from('stakes')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'captured')
    .eq('payer', user.id)
    .gt('refundable_until', new Date().toISOString());
  if (chargeError) throw chargeError;
  if ((count ?? 0) > 0) {
    throw new HttpError(409, 'A charge from the last 24 hours can still be corrected. Try again tomorrow.');
  }

  const release = async (stake: { id: string; payment_intent_id: string | null }) => {
    try {
      if (!stake.payment_intent_id) throw new Error('Missing payment intent');
      await cancelHold(stripe.paymentIntents, stake.payment_intent_id);
    } catch {
      throw new HttpError(503, 'Couldn’t confirm a card hold was released. Try deleting again later.');
    }
    const { error } = await admin.from('stakes').update({ status: 'released' }).eq('id', stake.id).eq('status', 'held');
    if (error) throw error;
  };
  const { data: held, error: heldError } = await admin.from('stakes').select('id, payment_intent_id').eq('payer', user.id).eq('status', 'held');
  if (heldError) throw heldError;
  for (const stake of held ?? []) await release(stake);
  // Pots and duels with this person, and money they confirm, stop; the other person's commitment
  // stays, and their own holds on it are released. So are partners' holds on this person's own pots,
  // which are deleted with the account.
  const { data: shared, error: sharedError } = await admin
    .from('commitments')
    .select('id, owner, title, active, stake_kind')
    .or(`stake_partner.eq.${user.id},verifier.eq.${user.id},owner.eq.${user.id}`);
  if (sharedError) throw sharedError;
  const sharedIds = (shared ?? []).map((c: { id: string }) => c.id);
  if (sharedIds.length > 0) {
    const { data: occs, error: occError } = await admin.from('occurrences').select('id').in('commitment_id', sharedIds).eq('status', 'open');
    if (occError) throw occError;
    const occIds = (occs ?? []).map((o: { id: string }) => o.id);
    if (occIds.length > 0) {
      const { data: otherHolds, error: otherError } = await admin
        .from('stakes')
        .select('id, payment_intent_id')
        .in('occurrence_id', occIds)
        .neq('payer', user.id)
        .eq('status', 'held');
      if (otherError) throw otherError;
      for (const stake of otherHolds ?? []) await release(stake);
    }
  }
  // Duel fields are cleared too: a duel row without them breaks the commitments check constraints,
  // and then deleting the user (which nulls stake_partner) fails.
  const { error: unlinkError } = await admin
    .from('commitments')
    .update({
      stake_kind: 'none', stake_cents: 0, stake_status: 'none', stake_partner: null, verifier: null,
      duel_mode: null, duel_unit: null, duel_side: null, duel_terms: null,
    })
    .or(`stake_partner.eq.${user.id},verifier.eq.${user.id}`);
  if (unlinkError) throw unlinkError;
  // Without this their money would quietly stop, or "I kept it" would count with nobody checking.
  const name = profile.display_name.trim().split(/\s+/)[0] || 'Your friend';
  await addActivity(admin, (shared ?? []).filter((c) => c.owner !== user.id && c.active && c.stake_kind !== 'none').map((c) => ({
    recipient: c.owner,
    kind: c.stake_kind === 'duel' ? 'duel' : 'money',
    title: c.title,
    body: `“${c.title}” has nothing on it any more. ${name} deleted their account`,
    commitment_id: c.id,
  })));

  if (profile.stripe_customer_id) {
    try {
      await stripe.customers.del(profile.stripe_customer_id);
    } catch (e) {
      console.error('customer delete failed', e);
    }
  }
  // Their photos: messages go with the account, and so do the photos in them.
  const bucket = admin.storage.from('message-images');
  for (;;) {
    const { data: files, error: listError } = await bucket.list(user.id, { limit: 100 });
    if (listError) {
      if (/not found/i.test(listError.message)) break; // no photo bucket yet: nothing to delete
      throw new HttpError(500, 'Couldn’t delete your photos. Try again.');
    }
    if (!files || files.length === 0) break;
    const { error: removeError } = await bucket.remove(files.map((f) => `${user.id}/${f.name}`));
    if (removeError) throw new HttpError(500, 'Couldn’t delete your photos. Try again.');
  }

  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) throw new HttpError(500, 'Couldn’t delete your account. Try again.');
  return json({ ok: true });
});
