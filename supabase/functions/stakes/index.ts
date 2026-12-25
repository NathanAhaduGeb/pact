// Stakes.
//   action "place":   places holds for my upcoming staked commitments (called right after committing).
//   action "respond": a partner accepts or declines a pot or duel invite.
//   action "leave":   a partner leaves a pot or duel they accepted. Anything under way or starting
//                     within 4 hours still counts; the owner carries on with nothing on it.
// Refunds are not here: only the person who confirms can correct a result (see confirm/).
import { addActivity, adminClient, dollars, HttpError, json, requireUser, serve, stripe } from '../_shared/core.ts';
import { placeHoldsForOccurrence, placeUpcomingHolds } from '../_shared/money.ts';
import { processReleases } from '../_shared/releases.ts';

serve(async (req, body) => {
  const admin = adminClient();
  const user = await requireUser(req, admin);
  const action = String(body.action ?? '');

  if (action === 'place') {
    await admin.rpc('ensure_my_days', { p_user: user.id }).then(() => undefined, () => undefined);
    await placeUpcomingHolds(admin, user.id);
    return json({ ok: true });
  }

  if (action === 'respond') {
    const commitmentId = String(body.commitment_id ?? '');
    const accept = body.accept === true;
    const { data: c } = await admin.from('commitments').select('*').eq('id', commitmentId).single();
    if (!c || !c.active || c.stake_partner !== user.id) throw new HttpError(404, 'That invite isn’t for you.');
    if (c.stake_status !== 'awaiting') throw new HttpError(409, 'This has already been answered.');

    if (c.stake_kind === 'pot' && body.invite_version !== c.invite_version) {
      throw new HttpError(409, 'This pot has changed. Reopen the invite to review its terms.');
    }
    if (accept && c.stake_kind === 'pot') {
      const { data: me } = await admin.from('profiles').select('has_payment_method').eq('id', user.id).single();
      if (!me?.has_payment_method) throw new HttpError(400, 'Add a card first.');
    }

    // Declining keeps the commitment going, just without money on it.
    // The duel fields have to go too, or the row breaks the commitments check constraints.
    const { data: answered, error: answerError } = await admin
      .from('commitments')
      .update(accept
        ? { stake_status: 'accepted' }
        : { stake_status: 'declined', stake_kind: 'none', stake_cents: 0, duel_mode: null, duel_unit: null, duel_side: null, duel_terms: null })
      .eq('id', c.id)
      .eq('stake_partner', user.id)
      .eq('invite_version', c.invite_version)
      .eq('stake_status', 'awaiting')
      .select('id');
    if (answerError) throw answerError;
    if (!answered || answered.length === 0) throw new HttpError(409, 'This has already been answered.');
    const { data: myName } = await admin.from('profiles').select('display_name').eq('id', user.id).single();
    const name = myName?.display_name || 'Your friend';

    if (accept) {
      // Join any open occurrences that haven't started yet.
      const { data: occs } = await admin
        .from('occurrences')
        .select('id, starts_at')
        .eq('commitment_id', c.id)
        .eq('status', 'open')
        .gt('ends_at', new Date().toISOString());
      for (const o of occs ?? []) {
        if (c.stake_kind === 'duel') {
          if (new Date(o.starts_at).getTime() <= Date.now()) continue; // too late to join today's
          await admin.from('participants').upsert({ occurrence_id: o.id, user_id: user.id }, { onConflict: 'occurrence_id,user_id', ignoreDuplicates: true });
        }
        if (new Date(o.starts_at).getTime() - Date.now() < 24 * 3600 * 1000) await placeHoldsForOccurrence(admin, o.id);
      }
    }

    await addActivity(admin, [{
      recipient: c.owner,
      actor: user.id,
      kind: 'stake_reply',
      commitment_id: c.id,
      title: c.title,
      body: accept
        ? `${c.stake_kind === 'duel' ? 'accepted your duel' : 'joined your pot'} on “${c.title}”`
        : c.stake_kind === 'duel'
          ? `passed on the duel for “${c.title}”`
          : `passed on the ${dollars(c.stake_cents * 2)} pot for “${c.title}”`,
    }]);
    return json({ ok: true, name });
  }

  if (action === 'leave') {
    const { data, error } = await admin.rpc('leave_commitment', { p_commitment: String(body.commitment_id ?? ''), p_user: user.id });
    if (error) throw error.code === 'P0001' ? new HttpError(409, error.message) : error;
    if (data?.length) await processReleases(admin, stripe, data as string[]);
    return json({ ok: true });
  }

  throw new HttpError(400, 'Unknown action.');
});
