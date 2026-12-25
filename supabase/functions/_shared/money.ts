// The money engine: placing holds and settling results.
//
// How money moves:
//  - When a staked commitment is about to start, each payer's card gets a hold (a PaymentIntent
//    with manual capture). Nothing is charged yet.
//  - Kept: the hold is cancelled. Nothing was ever charged, so there's nothing to refund.
//  - Kept only counts once the other person confirms it (see confirm/). Until then the hold stays.
//  - Missed: the hold is captured. The money lands in pact's Stripe balance: it's pact's revenue.
//    A stake says "captured" only once Stripe confirms it, and stays "held" until then: cron tries
//    again every 5 minutes (retryCharges). Interrupted holds are retried the same way.
//    For 24 hours the confirmer can correct the miss (confirm/ "revise"), which refunds it in full.
//    After that the charge is final. Nothing is paid out to anyone.
//  - Duels carry no money. Either the task kind (you both do it; whoever misses loses) or the
//    counter kind (most eggs wins). Optionally the winner gets something, or the loser does.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@23';
import { processReleases } from './releases.ts';
import { addActivity, CURRENCY, dollars, MISTAKE_WINDOW_HOURS, stripe } from './core.ts';

type Commitment = {
  id: string;
  owner: string;
  title: string;
  stake_kind: 'none' | 'solo' | 'pot' | 'duel';
  stake_cents: number;
  stake_partner: string | null;
  stake_status: string;
  verifier: string | null;
  duel_mode: 'task' | 'count' | null;
  duel_unit: string | null;
  duel_side: 'winner' | 'loser' | null;
  duel_terms: string | null;
};
type Occurrence = { id: string; commitment_id: string; starts_at: string; ends_at: string; status: string };
type Participant = { user_id: string; result: 'open' | 'claimed' | 'kept' | 'missed'; count: number | null };

// "7 eggs", "1 egg" (a plain trailing s is dropped for one).
export function amount(n: number, unit: string | null): string {
  const u = unit ?? '';
  return `${n} ${n === 1 && u.endsWith('s') ? u.slice(0, -1) : u}`.trim();
}
type StakeRow = {
  id: string;
  occurrence_id: string;
  payer: string;
  amount_cents: number;
  payment_intent_id: string | null;
  charge_id: string | null;
  status: string;
  refundable_until: string | null;
};

// Who puts money in for one occurrence. Duels carry no money.
function payersFor(c: Commitment): string[] {
  if (c.stake_kind === 'solo') return [c.owner];
  if (c.stake_kind === 'pot' && c.stake_status === 'accepted' && c.stake_partner) return [c.owner, c.stake_partner];
  return [];
}

// Who has to confirm a person's "I kept it". Null means it counts straight away (just my word).
export function confirmerFor(c: Commitment, userId: string, participantIds: string[]): string | null {
  if (c.stake_kind === 'solo') return c.verifier;
  if (c.stake_kind === 'pot') return c.stake_status === 'accepted' ? c.stake_partner : null;
  if (c.stake_kind === 'duel' && c.stake_partner && participantIds.length >= 2) {
    return userId === c.owner ? c.stake_partner : c.owner;
  }
  return null;
}

// Places holds for one occurrence. Safe to call repeatedly.
export async function placeHoldsForOccurrence(admin: SupabaseClient, occurrenceId: string) {
  const { data: occ } = await admin.from('occurrences').select('*').eq('id', occurrenceId).single();
  if (!occ || occ.status !== 'open') return;
  const { data: c } = await admin.from('commitments').select('*').eq('id', occ.commitment_id).single();
  if (!c) return;
  const commitment = c as Commitment;

  for (const payer of payersFor(commitment)) {
    // Claim the slot first so two runs can't both charge the same person.
    const { data: inserted } = await admin
      .from('stakes')
      .insert({ occurrence_id: occ.id, payer, amount_cents: commitment.stake_cents })
      .select('*')
      .maybeSingle();
    const stake = inserted ?? await interruptedStake(admin, occ.id, payer);
    if (!stake) continue; // already has one
    try {
      await authorizeStake(admin, stake as StakeRow, commitment);
    } catch (e) {
      console.error('hold still pending', stake.id, e);
    }
  }
}

// A stake whose hold never got an answer (same ages as runs_to_hold). Asking again uses the same
// idempotency key, so if Stripe did place the hold, this gets that one back instead of a second.
async function interruptedStake(admin: SupabaseClient, occurrenceId: string, payer: string) {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const { data } = await admin
    .from('stakes')
    .select('*')
    .eq('occurrence_id', occurrenceId)
    .eq('payer', payer)
    .eq('status', 'pending')
    .lt('created_at', ago(5))
    .gt('created_at', ago(23 * 60))
    .maybeSingle();
  return data;
}

async function authorizeStake(admin: SupabaseClient, stake: StakeRow, c: Commitment) {
  const { data: profile } = await admin
    .from('profiles')
    .select('stripe_customer_id, has_payment_method')
    .eq('id', stake.payer)
    .single();

  const fail = async (message: string) => {
    await admin.from('stakes').update({ status: 'failed', error: message }).eq('id', stake.id);
    await addActivity(admin, [{
      recipient: stake.payer,
      kind: 'money',
      body: `Couldn't hold ${dollars(stake.amount_cents)} for “${c.title}”`,
      note: message,
      occurrence_id: stake.occurrence_id,
      commitment_id: c.id,
    }]);
  };

  if (!profile?.stripe_customer_id || !profile.has_payment_method) {
    await fail('Add a card in Account to keep money on your commitments.');
    return;
  }

  let intent: Stripe.PaymentIntent;
  try {
    const customer = await stripe.customers.retrieve(profile.stripe_customer_id);
    const pm = !('deleted' in customer && customer.deleted)
      ? (customer as Stripe.Customer).invoice_settings?.default_payment_method
      : null;
    if (!pm) {
      await fail('Add a card in Account to keep money on your commitments.');
      return;
    }
    intent = await stripe.paymentIntents.create(
      {
        amount: stake.amount_cents,
        currency: CURRENCY,
        customer: profile.stripe_customer_id,
        payment_method: typeof pm === 'string' ? pm : pm.id,
        capture_method: 'manual',
        off_session: true,
        confirm: true,
        description: `pact stake: ${c.title}`,
        statement_descriptor_suffix: 'STAKE',
        metadata: { stake_id: stake.id, occurrence_id: stake.occurrence_id, commitment_id: c.id },
      },
      { idempotencyKey: `hold-${stake.id}` },
    );
  } catch (e) {
    // Only an answer from Stripe is a no. After a lost connection or an outage the hold may be there,
    // so the stake stays pending and cron asks again.
    if (e instanceof Stripe.errors.StripeCardError || e instanceof Stripe.errors.StripeInvalidRequestError) {
      await fail(e.message);
      return;
    }
    throw e;
  }

  // A database failure after authorization is not a declined card.
  if (intent.status === 'requires_capture') {
    const { data: saved, error } = await admin.from('stakes')
      .update({ status: 'held', payment_intent_id: intent.id, error: null })
      .eq('id', stake.id).select('id');
    if (error) throw error;
    if (!saved?.length) {
      // An edit removed the pending stake while Stripe was authorizing it.
      const { error: queueError } = await admin.from('hold_releases').upsert({
        payment_intent_id: intent.id, occurrence_id: stake.occurrence_id,
      });
      if (queueError) throw queueError;
      await processReleases(admin, stripe, [stake.occurrence_id]);
    }
  } else {
    await admin.from('stakes').update({ payment_intent_id: intent.id }).eq('id', stake.id);
    await fail('Your bank needs you to approve this. Open the app and update your card.');
  }
}

// Holds for everything starting in the next 24 hours that doesn't have one yet.
export async function placeUpcomingHolds(admin: SupabaseClient, onlyUser?: string) {
  const { data, error } = await admin.rpc('runs_to_hold', { p_user: onlyUser ?? null });
  if (error) {
    console.error('upcoming holds query failed', error);
    return;
  }
  await each('hold', (data ?? []) as string[], (id) => placeHoldsForOccurrence(admin, id));
}

// One run going wrong mustn't stop the ones after it; cron comes back to it.
async function each(what: string, ids: string[], fn: (id: string) => Promise<void>) {
  for (const id of ids) {
    try {
      await fn(id);
    } catch (e) {
      console.error(what, id, e);
    }
  }
}

// Charges a held stake, and says whether this call is the one that did. The money is pact's from here,
// unless the miss is corrected within 24 hours. Throws when Stripe hasn't settled it either way.
async function capture(admin: SupabaseClient, stake: StakeRow): Promise<boolean> {
  if (!stake.payment_intent_id) return false;
  let intent: Stripe.PaymentIntent;
  try {
    // No idempotency key: a hold can only be captured once, and a key would replay an old failure.
    intent = await stripe.paymentIntents.capture(stake.payment_intent_id);
  } catch (e) {
    // The reply can be lost after the card was charged, so ask Stripe what happened.
    intent = await stripe.paymentIntents.retrieve(stake.payment_intent_id);
    if (intent.status === 'requires_capture') throw e;
  }
  if (intent.status === 'processing' || intent.status === 'requires_capture') throw new Error(`Capture is ${intent.status}`);

  const charged = intent.status === 'succeeded';
  const { data: saved, error } = await admin.from('stakes').update(charged
    ? {
      status: 'captured',
      charge_id: typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id ?? null,
      captured_at: new Date().toISOString(),
      refundable_until: new Date(Date.now() + MISTAKE_WINDOW_HOURS * 3600 * 1000).toISOString(),
      error: null,
    }
    : { status: 'expired', error: `The hold was ${intent.status}` })
    .eq('id', stake.id).eq('status', 'held').select('id');
  if (error) throw error;
  return charged && !!saved?.length;
}

// Charges everyone who put money in on a run the owner missed, and tells them. Safe to call again.
async function chargeMiss(admin: SupabaseClient, occurrenceId: string) {
  const { data: occ } = await admin.from('occurrences').select('commitment_id').eq('id', occurrenceId).single();
  if (!occ) return;
  const { data: c } = await admin.from('commitments').select('*').eq('id', occ.commitment_id).single();
  if (!c) return;
  const commitment = c as Commitment;
  const { data: owner } = await admin.from('participants').select('result')
    .eq('occurrence_id', occurrenceId).eq('user_id', commitment.owner).maybeSingle();
  if (owner?.result !== 'missed') return; // corrected to kept in the meantime

  const { data: held } = await admin.from('stakes').select('*').eq('occurrence_id', occurrenceId).eq('status', 'held');
  const confirmer = confirmerFor(commitment, commitment.owner, [commitment.owner]);
  const names = confirmer ? await nameMap(admin, [confirmer]) : {};
  for (const s of (held ?? []) as StakeRow[]) {
    try {
      if (!await capture(admin, s)) continue;
    } catch (e) {
      console.error('charge still pending', s.id, e);
      continue;
    }
    const fix = confirmer && confirmer !== s.payer
      ? ` If that’s a mistake, ${names[confirmer] ?? 'your friend'} can correct it within 24 hours and it’s refunded`
      : confirmer
      ? ' If that’s a mistake, you can correct it within 24 hours and it’s refunded'
      : '';
    await addActivity(admin, [{
      recipient: s.payer,
      kind: 'money',
      body: `${dollars(s.amount_cents)} was charged for missing “${commitment.title}”.${fix}`,
      occurrence_id: occurrenceId,
      commitment_id: commitment.id,
      title: commitment.title,
    }]);
  }
}

// Cron: missed runs that settled but whose charge didn't go through (or was never tried).
export async function retryCharges(admin: SupabaseClient) {
  const { data, error } = await admin
    .from('stakes')
    .select('occurrence_id, occurrences!inner(status)')
    .eq('status', 'held')
    .eq('occurrences.status', 'resolved')
    .order('created_at')
    .limit(500);
  if (error) throw error;
  const ids = ((data ?? []) as { occurrence_id: string }[]).map((s) => s.occurrence_id);
  await each('charge', [...new Set(ids)], (id) => chargeMiss(admin, id));
}

// Settles an occurrence once everyone taking part has a result.
export async function settleOccurrence(admin: SupabaseClient, occurrenceId: string) {
  const { data: occ } = await admin.from('occurrences').select('*').eq('id', occurrenceId).single();
  if (!occ || (occ as Occurrence).status !== 'open') return;
  const { data: c } = await admin.from('commitments').select('*').eq('id', occ.commitment_id).single();
  const commitment = c as Commitment;
  const { data: parts } = await admin.from('participants').select('user_id, result, count').eq('occurrence_id', occurrenceId);
  const participants = (parts ?? []) as Participant[];
  if (participants.length === 0 || participants.some((p) => p.result === 'open' || p.result === 'claimed')) return;

  // Mark resolved first so a second caller can't settle twice.
  const { data: claimed } = await admin
    .from('occurrences')
    .update({ status: 'resolved', resolved_at: new Date().toISOString() })
    .eq('id', occurrenceId)
    .eq('status', 'open')
    .select('id');
  if (!claimed || claimed.length === 0) return;

  if (commitment.stake_kind === 'solo' || commitment.stake_kind === 'pot') {
    if (participants.find((p) => p.user_id === commitment.owner)?.result === 'missed') await chargeMiss(admin, occurrenceId);
    else await processReleases(admin, stripe, [occurrenceId]);
  } else {
    await announceDuel(admin, commitment, occurrenceId, participants);
  }
}

// Tells both sides of a duel how it ended: when it settles, and again if a miss is corrected after.
export async function announceDuel(admin: SupabaseClient, c: Commitment, occurrenceId: string, participants: Participant[]) {
  if (c.stake_kind !== 'duel' || !c.stake_partner || participants.length < 2) return;
  const notes = duelNotes(c, participants, await nameMap(admin, [c.owner, c.stake_partner]));
  await addActivity(admin, notes.map((n) => ({
    recipient: n.recipient,
    kind: 'duel',
    body: n.body,
    occurrence_id: occurrenceId,
    commitment_id: c.id,
    title: c.title,
  })));
}

// Marks anything still open an hour after it ended as missed, then settles it.
export async function closeOverdue(admin: SupabaseClient) {
  const { data, error } = await admin.rpc('runs_to_close');
  if (error) throw error;
  await each('overdue', (data ?? []) as string[], async (id) => {
    await lockForgottenCounts(admin, id);
    const { data: open } = await admin
      .from('participants')
      .update({ result: 'missed', auto: true, checked_at: new Date().toISOString() })
      .eq('occurrence_id', id)
      .eq('result', 'open')
      .select('user_id');
    for (const p of open ?? []) {
      await notifyResult(admin, id, (p as { user_id: string }).user_id, 'missed', null, true);
    }
    await settleOccurrence(admin, id);
  });
}

// Tells everyone who can see a commitment about a kept or missed result.
// Counter duels: someone who counted but never locked in their number gets it locked in for them,
// and their partner is asked to confirm it, instead of being marked missed.
async function lockForgottenCounts(admin: SupabaseClient, occurrenceId: string) {
  const { data: occ } = await admin.from('occurrences').select('commitment_id').eq('id', occurrenceId).single();
  if (!occ) return;
  const { data: c } = await admin.from('commitments').select('*').eq('id', occ.commitment_id).single();
  if (!c || (c as Commitment).duel_mode !== 'count') return;
  const { data: parts } = await admin.from('participants').select('user_id').eq('occurrence_id', occurrenceId);
  const ids = (parts ?? []).map((p: { user_id: string }) => p.user_id);
  const { data: locked } = await admin
    .from('participants')
    .update({ result: 'claimed', checked_at: new Date().toISOString() })
    .eq('occurrence_id', occurrenceId)
    .eq('result', 'open')
    .gt('count', 0)
    .select('user_id, count');
  for (const p of (locked ?? []) as { user_id: string; count: number }[]) {
    const confirmer = confirmerFor(c as Commitment, p.user_id, ids);
    if (!confirmer) continue;
    await addActivity(admin, [{
      recipient: confirmer,
      actor: p.user_id,
      kind: 'confirm_request',
      body: `got ${amount(p.count, (c as Commitment).duel_unit)} on “${c.title}”. Right?`,
      title: c.title,
      occurrence_id: occurrenceId,
      commitment_id: c.id,
    }]);
  }
}

export async function notifyResult(
  admin: SupabaseClient,
  occurrenceId: string,
  actor: string,
  result: 'kept' | 'missed',
  note: string | null,
  auto = false,
) {
  const { data: occ } = await admin.from('occurrences').select('commitment_id').eq('id', occurrenceId).single();
  if (!occ) return;
  const { data: c } = await admin.from('commitments').select('id, title, owner').eq('id', occ.commitment_id).single();
  if (!c) return;
  // Owner, stake partner, confirmer, viewers and everyone in a circle it's shared with.
  const { data: people } = await admin.rpc('commitment_audience', { p_commitment: c.id });
  const audience = new Set<string>([c.owner, ...((people ?? []) as { uid: string }[]).map((p) => p.uid)]);
  audience.delete(actor);
  await addActivity(admin, [...audience].map((recipient) => ({
    recipient,
    actor,
    kind: result,
    body: `${result === 'kept' ? 'kept' : auto ? 'didn’t check in for' : 'missed'} “${c.title}”`,
    title: c.title,
    note,
    occurrence_id: occurrenceId,
    commitment_id: c.id,
  })));
}

// Who won a duel, and what each person is told.
//  - task:  kept beats missed. Both kept, or both missed, is a draw.
//  - count: a missed (didn't take part, or the other person said no) loses to any confirmed count.
//           Otherwise the higher confirmed number wins; equal numbers are a draw.
//  - If the loser gets something and it's a draw because you both missed, you both get it.
function duelNotes(c: Commitment, participants: Participant[], names: Record<string, string>) {
  const a = c.owner;
  const b = c.stake_partner as string;
  const pa = participants.find((p) => p.user_id === a);
  const pb = participants.find((p) => p.user_id === b);
  const title = c.title;
  const terms = c.duel_terms;
  const isCount = c.duel_mode === 'count';
  const score = (p?: Participant) => (p?.result === 'kept' ? (isCount ? p.count ?? 0 : 1) : -1);
  const sa = score(pa);
  const sb = score(pb);
  const tally = (mine: number, theirs: number) =>
    isCount ? ` ${Math.max(mine, 0)} to ${Math.max(theirs, 0)}` : '';
  const notes: { recipient: string; body: string }[] = [];

  if (sa === sb) {
    const bothMissed = sa < 0;
    for (const me of [a, b]) {
      let body = bothMissed
        ? `You both missed “${title}”, so nobody won`
        : isCount
        ? `“${title}” was a tie: ${amount(Math.max(sa, 0), c.duel_unit)} each`
        : `You both did “${title}”. It’s a draw`;
      if (bothMissed && c.duel_side === 'loser' && terms) body = `You both missed “${title}”, so you both get: ${terms}`;
      notes.push({ recipient: me, body });
    }
    return notes;
  }

  const winner = sa > sb ? a : b;
  const loser = winner === a ? b : a;
  const ws = winner === a ? sa : sb;
  const ls = winner === a ? sb : sa;
  const wName = names[winner] ?? 'Your friend';
  const lName = names[loser] ?? 'your friend';
  const prizeForWinner = c.duel_side === 'winner' && terms ? `. You get: ${terms}` : c.duel_side === 'loser' && terms ? `. ${lName} gets: ${terms}` : '';
  const prizeForLoser = c.duel_side === 'loser' && terms ? `. You get: ${terms}` : c.duel_side === 'winner' && terms ? `. ${wName} gets: ${terms}` : '';
  notes.push({ recipient: winner, body: `You won “${title}”${tally(ws, ls)}${prizeForWinner}` });
  notes.push({ recipient: loser, body: `${wName} won “${title}”${tally(ls, ws)}${prizeForLoser}` });
  return notes;
}

async function nameMap(admin: SupabaseClient, ids: string[]): Promise<Record<string, string>> {
  const { data } = await admin.from('profiles').select('id, display_name').in('id', ids);
  const out: Record<string, string> = {};
  for (const p of (data ?? []) as { id: string; display_name: string }[]) out[p.id] = p.display_name.split(' ')[0] || p.display_name;
  return out;
}

// A claim nobody answered within 24 hours counts as kept. The confirmer is told either way.
export const CONFIRM_WINDOW_HOURS = 24;
export async function autoConfirm(admin: SupabaseClient) {
  const cutoff = new Date(Date.now() - CONFIRM_WINDOW_HOURS * 3600 * 1000).toISOString();
  const { data } = await admin
    .from('participants')
    .update({ result: 'kept', confirmed_at: new Date().toISOString() })
    .eq('result', 'claimed')
    .lt('checked_at', cutoff)
    .select('occurrence_id, user_id');
  const rows = (data ?? []) as { occurrence_id: string; user_id: string }[];
  for (const row of rows) {
    await notifyResult(admin, row.occurrence_id, row.user_id, 'kept', 'Counted as kept: nobody answered within 24 hours.');
  }
  await each('confirm', [...new Set(rows.map((r) => r.occurrence_id))], (id) => settleOccurrence(admin, id));
}
