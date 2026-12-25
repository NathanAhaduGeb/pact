// Changing a commitment after it's made.
//   action "save":   the owner's changes. More than 4 hours before it next starts they apply at once.
//                    Closer than that, the partner who confirms it has to approve, or the owner spends
//                    one of their 4 weekly moves (use_move).
//   action "answer": that partner approves or declines a waiting change.
//   action "end":    stops it for good. Anything under way or starting within 4 hours still counts.
// Today's run keeps its time (a new time starts the next day) and anything under way is left alone:
// see apply_commitment_edit and rebuild_occurrences in the migrations.
import { processReleases } from '../_shared/releases.ts';
import { addActivity, adminClient, HttpError, json, requireUser, serve, stripe } from '../_shared/core.ts';
import { placeUpcomingHolds } from '../_shared/money.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

const LOCK_HOURS = 4;

type Commitment = { id: string; owner: string; title: string; active: boolean; stake_kind: string; stake_status: string; stake_partner: string | null; verifier: string | null };

serve(async (req, body) => {
  const admin = adminClient();
  const user = await requireUser(req, admin);
  const action = String(body.action ?? '');

  if (action === 'save') {
    const changes = body.changes;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new HttpError(400, 'Nothing to save.');
    if (JSON.stringify(changes).length > 4000) throw new HttpError(400, 'That change is too big to save.');
    const { data } = await admin.from('commitments').select('*').eq('id', String(body.commitment_id ?? '')).maybeSingle();
    const c = data as Commitment | null;
    if (!c || !c.active || c.owner !== user.id) throw new HttpError(404, 'That commitment isn’t there any more.');

    const { data: next } = await admin
      .from('occurrences')
      .select('starts_at')
      .eq('commitment_id', c.id)
      .eq('status', 'open')
      .gt('starts_at', new Date().toISOString())
      .order('starts_at')
      .limit(1)
      .maybeSingle();
    const locked = !!next && Date.parse(next.starts_at) - Date.now() < LOCK_HOURS * 3600 * 1000;

    if (!locked) {
      await apply(admin, c.id, user.id, changes);
      return json({ status: 'saved' });
    }
    if (body.use_move === true) {
      const { data: left, error } = await admin.rpc('moves_left', { p_user: user.id });
      if (error) throw error;
      if (!left) throw new HttpError(409, 'You’ve used all 4 moves this week.');
      await apply(admin, c.id, user.id, changes, { usedMove: true });
      return json({ status: 'saved' });
    }
    const approver = confirmerOf(c);
    if (!approver) throw new HttpError(409, `It starts within ${LOCK_HOURS} hours, so changing it uses one of your moves.`);
    // One waiting change per commitment: a newer one replaces it.
    await admin.from('commitment_edits').delete().eq('commitment_id', c.id).eq('status', 'pending');
    const { error } = await admin.from('commitment_edits').insert({ commitment_id: c.id, requested_by: user.id, approver, changes });
    if (error) throw error;
    await addActivity(admin, [{
      recipient: approver,
      actor: user.id,
      kind: 'edit_request',
      title: c.title,
      body: `wants to change “${c.title}”`,
      commitment_id: c.id,
    }]);
    return json({ status: 'requested' });
  }

  if (action === 'answer') {
    const { data: e } = await admin
      .from('commitment_edits')
      .select('*')
      .eq('id', String(body.edit_id ?? ''))
      .eq('status', 'pending')
      .maybeSingle();
    if (!e || e.approver !== user.id) throw new HttpError(409, 'This has already been answered.');
    const approve = body.approve === true;
    const { data: c } = await admin.from('commitments').select('title').eq('id', e.commitment_id).maybeSingle();
    if (approve) {
      await apply(admin, e.commitment_id, e.requested_by, e.changes, { approvedBy: user.id, editId: e.id });
    } else {
      const { data: declined, error } = await admin.from('commitment_edits')
        .update({ status: 'declined', decided_at: new Date().toISOString() })
        .eq('id', e.id).eq('status', 'pending').select('id');
      if (error) throw error;
      if (!declined?.length) throw new HttpError(409, 'This has already been answered.');
    }
    const title = c?.title ?? 'your commitment';
    await addActivity(admin, [{
      recipient: e.requested_by,
      actor: user.id,
      kind: 'edit_reply',
      title,
      body: `${approve ? 'approved' : 'turned down'} your change to “${title}”`,
      commitment_id: e.commitment_id,
    }]);
    return json({ ok: true });
  }

  if (action === 'end') {
    const { data, error } = await admin.rpc('end_commitment', { p_commitment: String(body.commitment_id ?? ''), p_owner: user.id });
    if (error) throw error.code === 'P0001' ? new HttpError(409, error.message) : error;
    if (data?.length) await processReleases(admin, stripe, data as string[]);
    return json({ ok: true });
  }

  throw new HttpError(400, 'Unknown action.');
});

// Who approves a change inside the 4 hours: whoever confirms it was done. Nobody for "just my word"
// or a pot or duel the partner hasn't accepted, so those can only use a move.
function confirmerOf(c: Commitment): string | null {
  if (c.stake_kind === 'solo') return c.verifier;
  if ((c.stake_kind === 'pot' || c.stake_kind === 'duel') && c.stake_status === 'accepted') return c.stake_partner;
  return null;
}

async function apply(
  admin: SupabaseClient,
  commitmentId: string,
  owner: string,
  changes: unknown,
  opts: { approvedBy?: string; usedMove?: boolean; editId?: string } = {},
) {
  const { data, error } = await admin.rpc('apply_commitment_edit', {
    p_commitment: commitmentId,
    p_actor: owner,
    p_edit: changes,
    p_approved_by: opts.approvedBy ?? null,
    p_used_move: opts.usedMove ?? false,
    p_edit_id: opts.editId ?? null,
  });
  // The database's own checks ("Pick a date.") are written for people.
  if (error) throw error.code === 'P0001' ? new HttpError(400, error.message) : error;
  const ids = (data ?? []) as string[];

  // The edit transaction rebuilt these runs and queued their old holds.
  if (ids.length) await processReleases(admin, stripe, ids);
  await placeUpcomingHolds(admin, owner);
}
