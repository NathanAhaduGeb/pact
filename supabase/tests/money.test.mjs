// Settling, charging, refunding and confirming, with the real edge function code.
// Run with Node 22.18+ using node --test supabase/tests/*.test.mjs
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { fakeAdmin, fakeStripe, load, Stripe } from './fakes.mjs';

const { autoConfirm, closeOverdue, placeUpcomingHolds, retryCharges, settleOccurrence } = await import('../functions/_shared/money.ts');
const checkIn = await load('check-in');
const confirm = await load('confirm');
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const offline = () => new Stripe.errors.StripeConnectionError('Connection lost');

let db, admin, stripe;
// Jordan owns the commitment; Sam confirms it (and pays too, in a pot).
function setup({ kind = 'solo', result = 'open', held = true } = {}) {
  const payers = kind === 'solo' ? ['jordan'] : kind === 'pot' ? ['jordan', 'sam'] : [];
  db = {
    profiles: ['jordan', 'sam'].map((id) => ({ id, display_name: id, stripe_customer_id: `cus_${id}`, has_payment_method: true })),
    commitments: [{
      id: 'c1', owner: 'jordan', title: 'Run', stake_kind: kind, stake_cents: payers.length ? 1000 : 0, stake_status: 'accepted', active: true,
      stake_partner: kind === 'solo' ? null : 'sam', verifier: kind === 'duel' ? null : 'sam', duel_mode: kind === 'duel' ? 'task' : null,
    }],
    occurrences: [{ id: 'o1', commitment_id: 'c1', status: 'open', starts_at: ago(90), ends_at: ago(30) }],
    participants: [{ occurrence_id: 'o1', user_id: 'jordan', result, checked_at: ago(5), note: null }],
    stakes: [], activity: [], hold_releases: [],
  };
  if (kind === 'duel') db.participants.push({ occurrence_id: 'o1', user_id: 'sam', result: 'kept', checked_at: ago(5), note: null });
  stripe = fakeStripe();
  if (held) {
    payers.forEach((payer, i) => {
      stripe.intents[`pi_h${i}`] = { id: `pi_h${i}`, status: 'requires_capture', latest_charge: `ch_h${i}` };
      db.stakes.push({ id: `s${i}`, occurrence_id: 'o1', payer, amount_cents: 1000, status: 'held', payment_intent_id: `pi_h${i}`, created_at: ago(600) });
    });
  }
  admin = fakeAdmin(db, {
    runs_to_hold: () => ['o1'],
    runs_to_close: () => db.occurrences.filter((o) => o.status === 'open').map((o) => o.id),
    commitment_audience: () => [{ uid: 'jordan' }, { uid: 'sam' }],
    record_check_in: ({ p_user, p_result }) => { Object.assign(db.participants.find((p) => p.user_id === p_user), { result: p_result, checked_at: ago(0) }); },
  });
  globalThis.fakes = { admin, stripe };
}
const statuses = () => db.stakes.map((s) => s.status);
const told = (who, text) => db.activity.filter((a) => a.recipient === who && a.body.includes(text)).length;

beforeEach((t) => t.mock.method(console, 'error', () => {}));

test('a miss is charged once, and the payer is told once', async () => {
  setup();
  assert.equal((await checkIn('jordan', { occurrence_id: 'o1', result: 'missed' })).status, 'missed');
  await settleOccurrence(admin, 'o1');
  await retryCharges(admin);
  assert.deepEqual(statuses(), ['captured']);
  assert.equal(stripe.log.charges, 1);
  assert.equal(told('jordan', '$10 was charged'), 1);
});

test('a charge whose reply was lost is recorded as charged, so it can be refunded', async () => {
  setup({ result: 'missed' });
  stripe.lose.capture = offline();
  await settleOccurrence(admin, 'o1');
  assert.deepEqual(statuses(), ['captured']);
  assert.equal(stripe.log.charges, 1);
  assert.equal(told('jordan', '$10 was charged'), 1);
});

test('when Stripe is down the charge waits, and cron finishes it', async () => {
  setup({ kind: 'pot', result: 'missed' });
  stripe.refuse.capture = offline();
  await settleOccurrence(admin, 'o1');
  assert.deepEqual(statuses(), ['held', 'captured'], 'One payer’s trouble doesn’t hold up the other');
  assert.equal(told('jordan', 'charged'), 0);
  await retryCharges(admin);
  await retryCharges(admin);
  assert.deepEqual(statuses(), ['captured', 'captured']);
  assert.equal(stripe.log.charges, 2);
  assert.equal(told('jordan', '$10 was charged'), 1);
});

test('a run that settled just before the server stopped is still charged', async () => {
  setup({ result: 'missed' });
  db.occurrences[0].status = 'resolved';
  await retryCharges(admin);
  assert.deepEqual(statuses(), ['captured']);
});

test('a hold that is really gone is not called a charge', async () => {
  setup({ result: 'missed' });
  stripe.intents.pi_h0.status = 'canceled';
  await settleOccurrence(admin, 'o1');
  assert.deepEqual(statuses(), ['expired']);
  assert.equal(told('jordan', 'charged'), 0);
});

test('a kept run is never charged', async () => {
  setup({ result: 'kept' });
  await settleOccurrence(admin, 'o1');
  await retryCharges(admin);
  assert.equal(stripe.log.charges, 0);
});

test('"I kept it" waits for the confirmer, and nobody else can answer', async () => {
  setup();
  assert.equal((await checkIn('jordan', { occurrence_id: 'o1', result: 'kept' })).status, 'claimed');
  assert.equal(db.occurrences[0].status, 'open');
  assert.equal((await confirm('jordan', { action: 'answer', occurrence_id: 'o1', user_id: 'jordan', yes: true })).status, 403);
  assert.equal((await confirm('sam', { action: 'answer', occurrence_id: 'o1', user_id: 'jordan', yes: true })).ok, true);
  assert.equal(db.participants[0].result, 'kept');
  assert.equal(stripe.log.charges, 0);
  assert.equal((await confirm('sam', { action: 'answer', occurrence_id: 'o1', user_id: 'jordan', yes: false })).status, 409);
});

test('a "no" charges both people in a pot, and correcting it refunds both once', async () => {
  setup({ kind: 'pot', result: 'claimed' });
  await confirm('sam', { action: 'answer', occurrence_id: 'o1', user_id: 'jordan', yes: false });
  assert.deepEqual(statuses(), ['captured', 'captured']);
  assert.equal((await confirm('jordan', { action: 'revise', occurrence_id: 'o1', user_id: 'jordan' })).status, 403);
  assert.equal((await confirm('sam', { action: 'revise', occurrence_id: 'o1', user_id: 'jordan' })).refunded, 2000);
  assert.deepEqual(statuses(), ['refunded', 'refunded']);
  assert.equal(db.participants[0].result, 'kept');
  assert.equal((await confirm('sam', { action: 'revise', occurrence_id: 'o1', user_id: 'jordan' })).status, 409);
  assert.equal(stripe.log.refunds, 2);
});

test('a refund that fails can be tried again, even if it had gone through', async () => {
  setup({ result: 'missed' });
  await settleOccurrence(admin, 'o1');
  stripe.lose.refund = offline();
  assert.equal((await confirm('sam', { action: 'revise', occurrence_id: 'o1', user_id: 'jordan' })).status, 500);
  assert.deepEqual([statuses()[0], db.participants[0].result], ['captured', 'missed']);
  assert.equal((await confirm('sam', { action: 'revise', occurrence_id: 'o1', user_id: 'jordan' })).refunded, 1000);
  assert.deepEqual([statuses()[0], db.participants[0].result, stripe.log.refunds], ['refunded', 'kept', 1]);
});

test('correcting a miss before the charge goes through lets the hold go, and cron leaves it alone', async () => {
  setup({ result: 'missed' });
  stripe.refuse.capture = offline();
  await settleOccurrence(admin, 'o1');
  assert.equal((await confirm('sam', { action: 'revise', occurrence_id: 'o1', user_id: 'jordan' })).ok, true);
  await retryCharges(admin);
  assert.deepEqual([statuses()[0], db.participants[0].result, stripe.log.charges], ['released', 'kept', 0]);
});

test('a miss can’t be corrected after 24 hours', async () => {
  setup({ result: 'missed' });
  await settleOccurrence(admin, 'o1');
  db.participants[0].checked_at = ago(24 * 60 + 1);
  assert.equal((await confirm('sam', { action: 'revise', occurrence_id: 'o1', user_id: 'jordan' })).status, 409);
  assert.equal(stripe.log.refunds, 0);
});

test('an interrupted hold is picked up again without holding the money twice', async () => {
  setup({ held: false });
  stripe.lose.create = offline();
  await placeUpcomingHolds(admin);
  assert.deepEqual(statuses(), ['pending']);
  assert.equal(told('jordan', 'Couldn'), 0, 'Nobody said no');
  await placeUpcomingHolds(admin);
  assert.deepEqual(statuses(), ['pending'], 'Left alone at first: it may still be running');
  db.stakes[0].created_at = ago(6);
  await placeUpcomingHolds(admin);
  assert.deepEqual([statuses()[0], db.stakes[0].payment_intent_id, stripe.log.holds], ['held', 'pi_1', 1]);
});

test('a declined card is reported and not retried', async () => {
  setup({ held: false });
  stripe.refuse.create = new Stripe.errors.StripeCardError('Your card was declined.');
  await placeUpcomingHolds(admin);
  await placeUpcomingHolds(admin);
  assert.deepEqual([statuses()[0], stripe.log.holds, told('jordan', 'Couldn')], ['failed', 0, 1]);
});

test('closing overdue runs carries on past one that breaks', async () => {
  setup();
  db.occurrences.unshift({ id: 'broken', commitment_id: 'gone', status: 'open' });
  db.participants.unshift({ occurrence_id: 'broken', user_id: 'sam', result: 'missed' });
  await closeOverdue(admin);
  assert.equal(db.participants.find((p) => p.occurrence_id === 'o1').result, 'missed');
  assert.deepEqual(statuses(), ['captured']);
});

test('no answer within 24 hours counts as kept', async () => {
  setup({ result: 'claimed' });
  await autoConfirm(admin);
  assert.equal(db.participants[0].result, 'claimed');
  db.participants[0].checked_at = ago(24 * 60 + 1);
  await autoConfirm(admin);
  assert.deepEqual([db.participants[0].result, db.occurrences[0].status, stripe.log.charges], ['kept', 'resolved', 0]);
});

test('correcting a miss calls the duel again', async () => {
  setup({ kind: 'duel', result: 'missed' });
  await settleOccurrence(admin, 'o1');
  assert.equal(told('jordan', 'sam won'), 1);
  await confirm('sam', { action: 'revise', occurrence_id: 'o1', user_id: 'jordan' });
  assert.equal(told('jordan', 'a draw') + told('sam', 'a draw'), 2);
});
