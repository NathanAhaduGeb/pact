// Records "I kept it" or "I missed it" for one occurrence.
// In a counter duel, "kept" locks in your number (body.count), which your partner then confirms.
// Anything other than "just my word" needs the other person to confirm a "kept" before it counts,
// so a kept check-in becomes a claim and the confirmer is asked. Missing needs no confirmation.
import { addActivity, adminClient, HttpError, json, requireUser, serve } from '../_shared/core.ts';
import { amount, confirmerFor, notifyResult, settleOccurrence } from '../_shared/money.ts';

serve(async (req, body) => {
  const admin = adminClient();
  const user = await requireUser(req, admin);
  const occurrenceId = String(body.occurrence_id ?? '');
  const result = body.result === 'kept' ? 'kept' : body.result === 'missed' ? 'missed' : null;
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 280) : null;
  if (!result) throw new HttpError(400, 'Say whether you kept it or missed it.');

  const { data: occ } = await admin.from('occurrences').select('*').eq('id', occurrenceId).single();
  if (!occ) throw new HttpError(404, 'Not found.');
  if (occ.status !== 'open') throw new HttpError(409, 'This one is already settled.');
  if (Date.now() >= Date.parse(occ.ends_at) + 3600_000) {
    throw new HttpError(409, 'The check-in window has closed.');
  }
  if (result === 'kept' && new Date(occ.starts_at).getTime() > Date.now()) {
    throw new HttpError(409, 'It hasn’t started yet. Check in once you’ve done it.');
  }
  const { data: c } = await admin.from('commitments').select('*').eq('id', occ.commitment_id).single();
  const counting = c?.duel_mode === 'count';
  const count = Number(body.count);
  if (counting && result === 'kept' && (!Number.isInteger(count) || count < 0 || count > 100000)) {
    throw new HttpError(400, 'Lock in a number.');
  }
  const { data: parts } = await admin.from('participants').select('user_id').eq('occurrence_id', occurrenceId);
  const participantIds = (parts ?? []).map((p: { user_id: string }) => p.user_id);
  const confirmer = result === 'kept' ? confirmerFor(c, user.id, participantIds) : null;
  const next = confirmer ? 'claimed' : result;

  const { error } = await admin.rpc('record_check_in', {
    p_occurrence: occurrenceId,
    p_user: user.id,
    p_result: next,
    p_note: note,
    p_count: counting && result === 'kept' ? count : null,
  });
  if (error) throw error.code === 'P0001' ? new HttpError(409, error.message) : error;

  if (confirmer) {
    await addActivity(admin, [{
      recipient: confirmer,
      actor: user.id,
      kind: 'confirm_request',
      body: counting ? `got ${amount(count, c.duel_unit)} on “${c.title}”. Right?` : `says they kept “${c.title}”. Did they?`,
      title: c.title,
      note,
      occurrence_id: occurrenceId,
      commitment_id: c.id,
    }]);
    return json({ ok: true, status: 'claimed' });
  }

  await notifyResult(admin, occurrenceId, user.id, result, note);
  await settleOccurrence(admin, occurrenceId);
  return json({ ok: true, status: result });
});
