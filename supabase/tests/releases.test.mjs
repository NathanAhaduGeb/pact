// Run with Node 22.18+ using node --test supabase/tests/releases.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { cancelHold, processReleases } from '../functions/_shared/releases.ts';

test('a failed release stays queued for cron and only finishes after confirmation', async (t) => {
  t.mock.method(console, 'error', () => {});
  const pending = new Set(['pi_pending', 'pi_ok']);
  const attempts = [];
  const admin = {
    from(table) {
      assert.equal(table, 'hold_releases');
      return {
        select() { return this; },
        order() { return this; },
        limit() { return { data: [...pending].map(payment_intent_id => ({ payment_intent_id })) }; },
        update() { return { eq() {} }; },
      };
    },
    async rpc(name, { p_intent }) {
      assert.equal(name, 'finish_hold_release');
      assert.ok(pending.delete(p_intent));
      return { error: null };
    },
  };
  const stripe = {
    paymentIntents: {
      async cancel(id, params, options) {
        attempts.push(options.idempotencyKey);
        if (id === 'pi_pending' && attempts.length === 1) throw new Error('Connection lost');
        return { status: 'canceled' };
      },
      async retrieve() { return { status: 'requires_capture' }; },
    },
  };
  await processReleases(admin, stripe);
  assert.deepEqual([...pending], ['pi_pending']);
  await processReleases(admin, stripe);
  assert.equal(pending.size, 0);
  assert.deepEqual(attempts, ['release-pi_pending', 'release-pi_ok', 'release-pi_pending']);
});

test('a lost cancellation response is reconciled with Stripe', async () => {
  const intents = {
    async cancel() { throw new Error('Request timed out'); },
    async retrieve(id) {
      assert.equal(id, 'pi_done');
      return { status: 'canceled' };
    },
  };
  await cancelHold(intents, 'pi_done');
});

test('an unexpected Stripe status cannot be marked released', async () => {
  await assert.rejects(cancelHold({ async cancel() { return { status: 'processing' }; } }, 'pi_processing'));
});
