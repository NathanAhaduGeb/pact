// Runs the real edge functions in Node with a fake database and a fake Stripe.
import { registerHooks } from 'node:module';

const source = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const stubs = {
  'npm:stripe@23': source(`
    class StripeError extends Error {}
    class StripeCardError extends StripeError {}
    class StripeInvalidRequestError extends StripeError {}
    class StripeConnectionError extends StripeError {}
    export default class Stripe {
      static errors = { StripeError, StripeCardError, StripeInvalidRequestError, StripeConnectionError };
      static createFetchHttpClient() {}
      constructor() { return new Proxy({}, { get: (_, key) => globalThis.fakes.stripe[key] }); }
    }`),
  'npm:@supabase/supabase-js@2': source('export const createClient = () => new Proxy({}, { get: (_, key) => globalThis.fakes.admin[key] });'),
};
registerHooks({ resolve: (name, ctx, next) => (stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, ctx)) });

let handler;
globalThis.Deno = { env: { get: (k) => `test-${k}` }, serve: (h) => { handler = h; } };
export const { default: Stripe } = await import(stubs['npm:stripe@23']);

// Loads one edge function; call it as a signed-in person.
export async function load(name) {
  await import(`../functions/${name}/index.ts`);
  const mine = handler;
  return async (as, body) => {
    const res = await mine(new Request('http://test', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${as}` },
      body: JSON.stringify(body),
    }));
    return { status: res.status, ...(await res.json()) };
  };
}

// Tables are arrays of rows. Supports what the functions use, including one level of "table.column".
export function fakeAdmin(db, rpcs = {}) {
  const unique = { stakes: ['occurrence_id', 'payer'] };
  const value = (table, row, key) => {
    const [a, b] = key.split('.');
    return b ? db[a].find((r) => r.id === row[`${a.slice(0, -1)}_id`])?.[b] : row[a];
  };
  const from = (table) => {
    const tests = [];
    let op = 'select', patch, single = false, many;
    const run = () => {
      db[table] ??= [];
      let rows;
      if (op === 'insert') {
        rows = [patch].flat().map((r) => ({ id: `${table}-${db[table].length + 1}`, created_at: new Date().toISOString(), ...(table === 'stakes' ? { status: 'pending' } : {}), ...r }));
        const clash = unique[table] && rows.some((r) => db[table].some((x) => unique[table].every((k) => x[k] === r[k])));
        if (clash) return { data: null, error: { code: '23505' } };
        db[table].push(...rows);
      } else {
        rows = db[table].filter((r) => tests.every((t) => t(r)));
        if (op === 'update') rows.forEach((r) => Object.assign(r, patch));
        if (op === 'delete') db[table] = db[table].filter((r) => !rows.includes(r));
      }
      rows = rows.slice(0, many).map((r) => ({ ...r }));
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const q = {
      select: () => q,
      insert: (r) => { op = 'insert'; patch = r; return q; },
      update: (r) => { op = 'update'; patch = r; return q; },
      delete: () => { op = 'delete'; return q; },
      order: () => q,
      limit: (n) => { many = n; return q; },
      single: () => { single = true; return q; },
      maybeSingle: () => { single = true; return q; },
      then: (ok, no) => new Promise((r) => { r(run()); }).then(ok, no),
    };
    const compare = { eq: (a, b) => a === b, neq: (a, b) => a !== b, in: (a, b) => b.includes(a), lt: (a, b) => a < b, lte: (a, b) => a <= b, gt: (a, b) => a > b };
    for (const [name, is] of Object.entries(compare)) q[name] = (k, v) => { tests.push((r) => is(value(table, r, k), v)); return q; };
    return q;
  };
  return {
    from,
    rpc: async (name, args) => ({ data: rpcs[name]?.(args) ?? null, error: null }),
    auth: { getUser: async (token) => ({ data: { user: { id: token } }, error: null }) },
  };
}

// Holds money the way Stripe does. Put an error in `lose` or `refuse` to break the next call to a method:
// `lose` does the work and loses the reply, `refuse` does nothing.
export function fakeStripe() {
  const intents = {}, keys = {}, lose = {}, refuse = {};
  const log = { charges: 0, holds: 0, refunds: 0 };
  const call = (name, work) => async (...args) => {
    if (refuse[name]) { const e = refuse[name]; delete refuse[name]; throw e; }
    const out = { ...work(...args) };
    if (lose[name]) { const e = lose[name]; delete lose[name]; throw e; }
    return out;
  };
  const from = (id, was, status, count) => {
    if (intents[id].status !== was) throw Object.assign(new Stripe.errors.StripeInvalidRequestError(`It is ${intents[id].status}`), { code: 'payment_intent_unexpected_state' });
    intents[id].status = status;
    if (count) log[count] += 1;
    return intents[id];
  };
  return {
    intents, lose, refuse, log,
    customers: { retrieve: async () => ({ invoice_settings: { default_payment_method: 'pm_1' } }) },
    paymentIntents: {
      create: call('create', (_p, { idempotencyKey }) => {
        if (keys[idempotencyKey]) return keys[idempotencyKey];
        log.holds += 1;
        const id = `pi_${log.holds}`;
        return keys[idempotencyKey] = intents[id] = { id, status: 'requires_capture', latest_charge: `ch_${id}` };
      }),
      capture: call('capture', (id) => from(id, 'requires_capture', 'succeeded', 'charges')),
      cancel: call('cancel', (id) => from(id, 'requires_capture', 'canceled')),
      retrieve: call('retrieve', (id) => intents[id]),
    },
    refunds: {
      create: call('refund', ({ payment_intent: id }) => {
        if (intents[id].refunded) throw Object.assign(new Stripe.errors.StripeInvalidRequestError('Already refunded'), { code: 'charge_already_refunded' });
        intents[id].refunded = true;
        log.refunds += 1;
        return { id: `re_${id}` };
      }),
    },
  };
}
