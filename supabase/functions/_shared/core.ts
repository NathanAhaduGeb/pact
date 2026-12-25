// Shared helpers for every pact edge function.
import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@23';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function env(name: string, fallback?: string): string {
  const v = Deno.env.get(name) ?? (fallback ? Deno.env.get(fallback) : undefined);
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export function adminClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Created on first use, so functions that never touch money (check-in, confirm,
// push...) still run before a Stripe key is set. A money call without the key fails
// with "Missing environment variable STRIPE_SECRET_KEY".
let stripeClient: Stripe | null = null;
function stripeNow(): Stripe {
  stripeClient ??= new Stripe(env('STRIPE_SECRET_KEY'), { httpClient: Stripe.createFetchHttpClient() });
  return stripeClient;
}
export const stripe = new Proxy({} as Stripe, {
  get: (_target, key) => Reflect.get(stripeNow(), key),
});

// True when the request carries the cron secret. Compared in constant time, so response timing
// can't be used to guess it a character at a time.
export function hasCronSecret(req: Request): boolean {
  const secret = Deno.env.get('CRON_SECRET');
  const given = req.headers.get('x-cron-secret');
  if (!secret || !given) return false;
  const a = new TextEncoder().encode(secret);
  const b = new TextEncoder().encode(given);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ (b[i % (b.length || 1)] ?? 0);
  return diff === 0;
}

export const CURRENCY = 'usd';
export const MISTAKE_WINDOW_HOURS = 24;

// Resolves the signed-in user from the request's bearer token.
export async function requireUser(req: Request, admin: SupabaseClient): Promise<User> {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sign in first.');
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Your session expired. Sign in again.');
  return data.user;
}

// Wraps a handler with CORS, JSON parsing and error responses.
export function serve(handler: (req: Request, body: Record<string, unknown>) => Promise<Response>) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    try {
      const body = req.headers.get('content-type')?.includes('application/json')
        ? ((await req.json()) as Record<string, unknown>)
        : {};
      return await handler(req, body);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      const message = e instanceof Stripe.errors.StripeError ? e.message : 'Something went wrong. Try again.';
      console.error(e);
      return json({ error: message }, 500);
    }
  });
}

export async function getProfile(admin: SupabaseClient, id: string) {
  const { data, error } = await admin.from('profiles').select('*').eq('id', id).single();
  if (error || !data) throw new HttpError(404, 'Profile not found.');
  return data as {
    id: string;
    display_name: string;
    timezone: string;
    stripe_customer_id: string | null;
    has_payment_method: boolean;
  };
}

// Creates the Stripe customer for a person the first time it's needed.
export async function ensureCustomer(admin: SupabaseClient, user: User): Promise<string> {
  const profile = await getProfile(admin, user.id);
  if (profile.stripe_customer_id) return profile.stripe_customer_id;
  const customer = await stripe.customers.create(
    { email: user.email ?? undefined, name: profile.display_name || undefined, metadata: { user_id: user.id } },
    { idempotencyKey: `customer-${user.id}` },
  );
  await admin.from('profiles').update({ stripe_customer_id: customer.id }).eq('id', user.id);
  return customer.id;
}

export async function addActivity(
  admin: SupabaseClient,
  rows: {
    recipient: string;
    actor?: string | null;
    kind: string;
    body: string;
    title?: string | null;
    note?: string | null;
    occurrence_id?: string | null;
    commitment_id?: string | null;
  }[],
) {
  if (rows.length === 0) return;
  const { error } = await admin.from('activity').insert(rows);
  if (error) console.error('activity insert failed', error);
}

export function dollars(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}
