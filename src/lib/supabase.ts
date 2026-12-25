import 'expo-sqlite/localStorage/install';
import { AppState } from 'react-native';
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';

export const supabaseConfigured = url.length > 0 && key.length > 0;

export const supabase = createClient(url || 'http://localhost:54321', key || 'missing-key', {
  auth: {
    storage: localStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});

// One plain sentence for whatever went wrong. Messages our own database functions raise
// (`raise exception`, code P0001) and our edge functions return are written for people and pass
// through. Anything else (a dropped connection, a constraint, a Postgres or HTTP error) gets
// plain words instead of the raw text.
export function friendlyError(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  const { message = '', code = '' } = (e && typeof e === 'object' ? e : {}) as { message?: string; code?: string };
  if (code === 'P0001' && message) return message;
  if (/network|fetch|failed to send|timed? ?out|offline|internet/i.test(message)) {
    return 'Can’t reach pact. Check your connection and try again.';
  }
  if (/only request this after/i.test(message)) return message; // "…after 40 seconds." is already plain
  if (/rate limit/i.test(message)) return 'Too many tries. Wait a few minutes, then try again.';
  if (/jwt|refresh token|session/i.test(message)) return 'Your session expired. Sign in again.';
  return fallback;
}

// Calls one of our edge functions and throws a readable error.
export async function callFunction<T = unknown>(name: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let message = friendlyError(error);
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json();
        if (parsed?.error) message = parsed.error;
      } catch {
        // keep the default message
      }
    }
    throw new Error(message);
  }
  return data as T;
}
