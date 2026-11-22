// The other person's side of a check-in.
//   action "answer": yes (it counts as kept) or no (it counts as missed) to someone's "I kept it".
//   action "revise": within 24 hours, the confirmer corrects a missed result to kept. Any money that
//                    was charged for it is refunded. Only the confirmer can do this, never the person
//                    who checked in, so nobody can talk their own way out of a miss.
import { addActivity, adminClient, dollars, HttpError, json, requireUser, serve, stripe } from '../_shared/core.ts';
import { CONFIRM_WINDOW_HOURS, confirmerFor, notifyResult, settleOccurrence } from '../_shared/money.ts';

serve(async (req, body) => {
  const admin = adminClient();
  const me = await requireUser(req, admin);
  const action = String(body.action ?? '');
  const occurrenceId = String(body.occurrence_id ?? '');
  const userId = String(body.user_id ?? '');

  const { data: occ } = await admin.from('occurrences').select('*').eq('id', occurrenceId).single();
  if (!occ) throw new HttpError(404, 'Not found.');
  const { data: c } = await admin.from('commitments').select('*').eq('id', occ.commitment_id).single();
  const { data: parts } = await admin.from('participants').select('*').eq('occurrence_id', occurrenceId);
  const participantIds = (parts ?? []).map((p: { user_id: string }) => p.user_id);
  const target = (parts ?? []).find((p: { user_id: string }) => p.user_id === userId);
  if (!c || !target) throw new HttpError(404, 'Not found.');
  if (confirmerFor(c, userId, participantIds) !== me.id) throw new HttpError(403, 'Only the person confirming this can answer.');

  if (action === 'answer') {
    const yes = body.yes === true;
    const { data: updated } = await admin
      .from('participants')
      .update({ result: yes ? 'kept' : 'missed', disputed: !yes, confirmed_by: me.id, confirmed_at: new Date().toISOString() })
      .eq('occurrence_id', occurrenceId)
      .eq('user_id', userId)
      .eq('result', 'claimed')
      .select('user_id');
    if (!updated || updated.length === 0) throw new HttpError(409, 'This has already been answered.');

    await addActivity(admin, [{
      recipient: userId,
      actor: me.id,
      kind: yes ? 'confirmed' : 'disputed',
      body: yes ? `confirmed you kept “${c.title}”` : `said you didn’t keep “${c.title}”`,
      title: c.title,
      occurrence_id: occurrenceId,
      commitment_id: c.id,
    }]);
    await notifyResult(admin, occurrenceId, userId, yes ? 'kept' : 'missed', target.note);
    await settleOccurrence(admin, occurrenceId);
    return json({ ok: true });
  }

  if (action === 'revise') {
    if (target.result !== 'missed') throw new HttpError(409, 'Only a missed result can be corrected.');
    const decidedAt = Date.parse(target.confirmed_at ?? target.checked_at ?? '');
    if (!decidedAt || Date.now() - decidedAt > CONFIRM_WINDOW_HOURS * 3600 * 1000) {
      throw new HttpError(409, 'The 24 hours to correct this have passed.');
    }
    await admin
      .from('participants')
      .update({ result: 'kept', disputed: false, confirmed_by: me.id, confirmed_at: new Date().toISOString() })
      .eq('occurrence_id', occurrenceId)
      .eq('user_id', userId);

    // Refund anything charged for this occurrence that hasn't been paid out yet.
    const { data: stakes } = await admin
      .from('stakes')
      .select('*')
      .eq('occurrence_id', occurrenceId)
      .eq('status', 'captured')
      .in('transfer_status', ['pending', 'blocked']);
    let refunded = 0;
    for (const s of stakes ?? []) {
      const { data: claimed } = await admin
        .from('stakes')
        .update({ status: 'refunded', transfer_status: 'none' })
        .eq('id', s.id)
        .eq('status', 'captured')
        .select('id');
      if (!claimed || claimed.length === 0) continue;
      await stripe.refunds.create({ payment_intent: s.payment_intent_id, metadata: { stake_id: s.id } }, { idempotencyKey: `refund-${s.id}` });
      refunded += s.amount_cents;
      await addActivity(admin, [{
        recipient: s.payer,
        kind: 'money',
        body: `${dollars(s.amount_cents)} refunded for “${c.title}”`,
        occurrence_id: occurrenceId,
        commitment_id: c.id,
      }]);
    }

    await addActivity(admin, [{
      recipient: userId,
      actor: me.id,
      kind: 'confirmed',
      body: `corrected “${c.title}” to kept${refunded ? '. Your money was refunded' : ''}`,
      title: c.title,
      occurrence_id: occurrenceId,
      commitment_id: c.id,
    }]);
    // If it hadn't settled yet (a duel waiting on the other person), settle now.
    if (occ.status === 'open') await settleOccurrence(admin, occurrenceId);
    return json({ ok: true, refunded });
  }

  throw new HttpError(400, 'Unknown action.');
});
