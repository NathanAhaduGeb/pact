// The money engine: placing holds, settling results, paying out after the mistake window.
//
// How money moves:
//  - When a staked commitment is about to start, each payer's card gets a hold (a PaymentIntent
//    with manual capture). Nothing is charged yet.
//  - Kept: the hold is cancelled. Nothing was ever charged, so there's nothing to refund.
//  - Kept only counts once the other person confirms it (see confirm/). Until then the hold stays.
//  - Missed: the hold is captured. The money waits 24 hours (the mistake window, during which the
//    confirmer can correct it and it's refunded), then it's transferred to the cause. Card fees come out
//    of the transferred amount, so ledger never keeps any of it.
//  - Duels carry no money. The loser does the punishment they both agreed to.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@23';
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
  punishment: string | null;
};
type Occurrence = { id: string; commitment_id: string; starts_at: string; ends_at: string; status: string };
type Participant = { user_id: string; result: 'open' | 'claimed' | 'kept' | 'missed' };
type StakeRow = {
  id: string;
  occurrence_id: string;
  payer: string;
  amount_cents: number;
  payment_intent_id: string | null;
  charge_id: string | null;
  status: string;
  recipient_kind: 'winner' | 'cause' | null;
  recipient_user: string | null;
  payable_after: string | null;
  transfer_status: string;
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
    if (!inserted) continue; // already has a stake row
    await authorizeStake(admin, inserted as StakeRow, commitment);
  }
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

  try {
    const customer = await stripe.customers.retrieve(profile.stripe_customer_id);
    const pm = !('deleted' in customer && customer.deleted)
      ? (customer as Stripe.Customer).invoice_settings?.default_payment_method
      : null;
    if (!pm) {
      await fail('Add a card in Account to keep money on your commitments.');
      return;
    }
    const intent = await stripe.paymentIntents.create(
      {
        amount: stake.amount_cents,
        currency: CURRENCY,
        customer: profile.stripe_customer_id,
        payment_method: typeof pm === 'string' ? pm : pm.id,
        capture_method: 'manual',
        off_session: true,
        confirm: true,
        transfer_group: stake.occurrence_id,
        description: `ledger hold: ${c.title}`,
        statement_descriptor_suffix: 'LDGR HOLD',
        metadata: { stake_id: stake.id, occurrence_id: stake.occurrence_id, commitment_id: c.id },
      },
      { idempotencyKey: `hold-${stake.id}` },
    );
    if (intent.status === 'requires_capture') {
      await admin.from('stakes').update({ status: 'held', payment_intent_id: intent.id, error: null }).eq('id', stake.id);
    } else {
      await admin.from('stakes').update({ payment_intent_id: intent.id }).eq('id', stake.id);
      await fail('Your bank needs you to approve this. Open the app and update your card.');
    }
  } catch (e) {
    const message = e instanceof Stripe.errors.StripeError ? e.message : 'The hold failed.';
    await fail(message);
  }
}

// Holds for everything starting in the next 24 hours that doesn't have one yet.
export async function placeUpcomingHolds(admin: SupabaseClient, onlyOwner?: string) {
  const soon = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  const { data, error } = await admin
    .from('occurrences')
    .select('id, commitments!inner(owner, stake_kind, stake_status, stake_partner)')
    .eq('status', 'open')
    .lt('starts_at', soon)
    .gt('ends_at', new Date().toISOString())
    .neq('commitments.stake_kind', 'none')
    .limit(500);
  if (error) {
    console.error('upcoming holds query failed', error);
    return;
  }
  type Row = { id: string; commitments: { owner: string; stake_partner: string | null } };
  for (const row of (data ?? []) as unknown as Row[]) {
    if (onlyOwner && row.commitments.owner !== onlyOwner && row.commitments.stake_partner !== onlyOwner) continue;
    await placeHoldsForOccurrence(admin, row.id);
  }
}

async function release(admin: SupabaseClient, stake: StakeRow) {
  if (stake.status !== 'held' || !stake.payment_intent_id) return;
  try {
    await stripe.paymentIntents.cancel(stake.payment_intent_id);
  } catch (e) {
    console.error('release failed', stake.id, e);
  }
  await admin.from('stakes').update({ status: 'released' }).eq('id', stake.id);
}

async function capture(admin: SupabaseClient, stake: StakeRow, recipientKind: 'winner' | 'cause', recipientUser: string | null) {
  if (stake.status !== 'held' || !stake.payment_intent_id) return false;
  try {
    const intent = await stripe.paymentIntents.capture(stake.payment_intent_id, {}, { idempotencyKey: `capture-${stake.id}` });
    const chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id ?? null;
    const payableAfter = new Date(Date.now() + MISTAKE_WINDOW_HOURS * 3600 * 1000).toISOString();
    await admin.from('stakes').update({
      status: 'captured',
      charge_id: chargeId,
      captured_at: new Date().toISOString(),
      payable_after: payableAfter,
      recipient_kind: recipientKind,
      recipient_user: recipientUser,
      transfer_status: 'pending',
    }).eq('id', stake.id);
    return true;
  } catch (e) {
    console.error('capture failed', stake.id, e);
    const message = e instanceof Stripe.errors.StripeError ? e.message : 'Capture failed';
    await admin.from('stakes').update({ status: 'expired', error: message }).eq('id', stake.id);
    return false;
  }
}

// Settles an occurrence once everyone taking part has a result.
export async function settleOccurrence(admin: SupabaseClient, occurrenceId: string) {
  const { data: occ } = await admin.from('occurrences').select('*').eq('id', occurrenceId).single();
  if (!occ || (occ as Occurrence).status !== 'open') return;
  const { data: c } = await admin.from('commitments').select('*').eq('id', occ.commitment_id).single();
  const commitment = c as Commitment;
  const { data: parts } = await admin.from('participants').select('user_id, result').eq('occurrence_id', occurrenceId);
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

  const { data: stakeRows } = await admin.from('stakes').select('*').eq('occurrence_id', occurrenceId);
  const stakes = (stakeRows ?? []) as StakeRow[];
  const byPayer = (id: string) => stakes.find((s) => s.payer === id);
  const result = (id: string) => participants.find((p) => p.user_id === id)?.result;
  const notes: { recipient: string; body: string }[] = [];
  const title = commitment.title;

  if (commitment.stake_kind === 'solo' || commitment.stake_kind === 'pot') {
    const missed = result(commitment.owner) === 'missed';
    for (const s of stakes) {
      if (missed) {
        if (await capture(admin, s, 'cause', null)) {
          notes.push({ recipient: s.payer, body: `${dollars(s.amount_cents)} from “${title}” goes to the cause in 24 hours` });
        }
      } else {
        await release(admin, s);
        if (s.status === 'held') notes.push({ recipient: s.payer, body: `“${title}” was kept. Your ${dollars(s.amount_cents)} hold was released` });
      }
    }
  } else if (commitment.stake_kind === 'duel' && commitment.stake_partner && participants.length >= 2) {
    // No money in a duel: whoever missed owes the punishment.
    const a = commitment.owner;
    const b = commitment.stake_partner;
    const ra = result(a);
    const rb = result(b);
    const punishment = commitment.punishment ?? 'does the punishment';
    const names = await nameMap(admin, [a, b]);
    if (ra === 'kept' && rb === 'kept') {
      notes.push({ recipient: a, body: `You both kept “${title}”. No punishment` });
      notes.push({ recipient: b, body: `You both kept “${title}”. No punishment` });
    } else if (ra === 'missed' && rb === 'missed') {
      notes.push({ recipient: a, body: `You both missed “${title}”, so you both owe it: ${punishment}` });
      notes.push({ recipient: b, body: `You both missed “${title}”, so you both owe it: ${punishment}` });
    } else {
      const loser = ra === 'missed' ? a : b;
      const winner = loser === a ? b : a;
      notes.push({ recipient: loser, body: `You lost the “${title}” duel. You owe ${names[winner] ?? 'your partner'}: ${punishment}` });
      notes.push({ recipient: winner, body: `You won the “${title}” duel. ${names[loser] ?? 'Your partner'} owes you: ${punishment}` });
    }
  }

  await addActivity(admin, notes.map((n) => ({
    recipient: n.recipient,
    kind: commitment.stake_kind === 'duel' ? 'punishment' : 'money',
    body: n.body,
    occurrence_id: occurrenceId,
    commitment_id: commitment.id,
    title,
  })));
}

// Marks anything still open an hour after it ended as missed, then settles it.
export async function closeOverdue(admin: SupabaseClient) {
  const cutoff = new Date(Date.now() - 3600 * 1000).toISOString();
  const { data } = await admin
    .from('occurrences')
    .select('id, commitment_id, commitments!inner(title, owner, stake_partner)')
    .eq('status', 'open')
    .lt('ends_at', cutoff)
    .limit(500);
  for (const row of (data ?? []) as unknown as { id: string; commitment_id: string; commitments: { title: string } }[]) {
    const { data: open } = await admin
      .from('participants')
      .update({ result: 'missed', auto: true, checked_at: new Date().toISOString() })
      .eq('occurrence_id', row.id)
      .eq('result', 'open')
      .select('user_id');
    for (const p of open ?? []) {
      await notifyResult(admin, row.id, (p as { user_id: string }).user_id, 'missed', null, true);
    }
    await settleOccurrence(admin, row.id);
  }
}

// Tells everyone who can see a commitment about a kept or missed result.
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
  const { data: c } = await admin.from('commitments').select('id, title, owner, stake_partner').eq('id', occ.commitment_id).single();
  if (!c) return;
  const { data: viewers } = await admin.from('commitment_viewers').select('viewer').eq('commitment_id', c.id);
  const audience = new Set<string>([c.owner, ...(c.stake_partner ? [c.stake_partner] : []), ...(viewers ?? []).map((v: { viewer: string }) => v.viewer)]);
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

// Pays out captured money once the mistake window has passed.
export async function runPayouts(admin: SupabaseClient) {
  const { data } = await admin
    .from('stakes')
    .select('*')
    .eq('status', 'captured')
    .in('transfer_status', ['pending', 'blocked'])
    .lt('payable_after', new Date().toISOString())
    .limit(200);
  const causeAccount = Deno.env.get('CAUSE_STRIPE_ACCOUNT_ID') ?? null;

  for (const s of (data ?? []) as StakeRow[]) {
    let destination: string | null = null;
    if (s.recipient_kind === 'cause') {
      destination = causeAccount;
    } else if (s.recipient_user) {
      const { data: p } = await admin.from('profiles').select('stripe_account_id, payouts_enabled').eq('id', s.recipient_user).single();
      destination = p?.payouts_enabled ? p.stripe_account_id : null;
    }
    if (!destination || !s.charge_id) {
      if (s.transfer_status !== 'blocked') {
        await admin.from('stakes').update({ transfer_status: 'blocked' }).eq('id', s.id);
        if (s.recipient_kind === 'winner' && s.recipient_user) {
          await addActivity(admin, [{
            recipient: s.recipient_user,
            kind: 'money',
            body: `Set up payouts in Account to receive ${dollars(s.amount_cents)}`,
            occurrence_id: s.occurrence_id,
          }]);
        }
      }
      continue;
    }
    try {
      const charge = await stripe.charges.retrieve(s.charge_id, { expand: ['balance_transaction'] });
      const bt = charge.balance_transaction as Stripe.BalanceTransaction | null;
      const fee = bt && typeof bt === 'object' ? bt.fee : 0;
      const net = Math.max(0, s.amount_cents - fee);
      if (net === 0) {
        await admin.from('stakes').update({ transfer_status: 'paid' }).eq('id', s.id);
        continue;
      }
      const transfer = await stripe.transfers.create(
        {
          amount: net,
          currency: CURRENCY,
          destination,
          source_transaction: s.charge_id,
          transfer_group: s.occurrence_id,
          metadata: { stake_id: s.id },
        },
        { idempotencyKey: `transfer-${s.id}` },
      );
      await admin.from('stakes').update({ transfer_status: 'paid', transfer_id: transfer.id }).eq('id', s.id);
    } catch (e) {
      console.error('transfer failed', s.id, e);
    }
  }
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
  const seen = new Set<string>();
  for (const row of (data ?? []) as { occurrence_id: string; user_id: string }[]) {
    await notifyResult(admin, row.occurrence_id, row.user_id, 'kept', 'Counted as kept: nobody answered within 24 hours.');
    if (!seen.has(row.occurrence_id)) {
      seen.add(row.occurrence_id);
      await settleOccurrence(admin, row.occurrence_id);
    }
  }
}
