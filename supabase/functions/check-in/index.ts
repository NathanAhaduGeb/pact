// Records "I kept it" or "I missed it" for one occurrence.
// Anything other than "just my word" needs the other person to confirm a "kept" before it counts,
// so a kept check-in becomes a claim and the confirmer is asked. Missing needs no confirmation.
import { addActivity, adminClient, HttpError, json, requireUser, serve } from '../_shared/core.ts';
import { confirmerFor, notifyResult, settleOccurrence } from '../_shared/money.ts';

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
  if (result === 'kept' && new Date(occ.starts_at).getTime() > Date.now()) {
    throw new HttpError(409, 'It hasn’t started yet. Check in once you’ve done it.');
  }
  const { data: c } = await admin.from('commitments').select('*').eq('id', occ.commitment_id).single();
  const { data: parts } = await admin.from('participants').select('user_id').eq('occurrence_id', occurrenceId);
  const participantIds = (parts ?? []).map((p: { user_id: string }) => p.user_id);
  const confirmer = result === 'kept' ? confirmerFor(c, user.id, participantIds) : null;
  const next = confirmer ? 'claimed' : result;

  const { data: updated } = await admin
    .from('participants')
    .update({ result: next, note, checked_at: new Date().toISOString() })
    .eq('occurrence_id', occurrenceId)
    .eq('user_id', user.id)
    .eq('result', 'open')
    .select('user_id');
  if (!updated || updated.length === 0) throw new HttpError(409, 'You’ve already checked in for this one.');

  if (confirmer) {
    await addActivity(admin, [{
      recipient: confirmer,
      actor: user.id,
      kind: 'confirm_request',
      body: `says they kept “${c.title}”. Did they?`,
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
