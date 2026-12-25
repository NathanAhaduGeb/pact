import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Alert } from 'react-native';
import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import * as Localization from 'expo-localization';
import { forgetPushToken } from './push';
import { friendlyError, supabase } from './supabase';
import type { Profile } from './types';
import { onReturn } from './useLoad';

interface SessionState {
  loaded: boolean;
  failed: boolean; // couldn't load, or it's taking too long: offer to try again
  retry: () => Promise<void>;
  session: Session | null;
  profile: Profile | null;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const PENDING_INVITE_KEY = 'pact.pendingInvite';

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  // Which signed-in user the profile was last loaded for; anything else means "still loading".
  const [profileFor, setProfileFor] = useState<string | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  const loadSession = useCallback(async () => {
    const { data, error } = await supabase.auth.getSession();
    // Offline with a sign-in that needs renewing: they're still signed in, so not the welcome screen.
    if (isAuthRetryableFetchError(error)) {
      setFailed(true);
      return;
    }
    setSession(data.session);
    setAuthLoaded(true);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSession();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      if (next) setAuthLoaded(true);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadSession]);

  const userId = session?.user.id ?? null;

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from('profiles')
      .select('id, display_name, tone, timezone, has_payment_method, push_enabled, tier, tier_seen')
      .eq('id', userId)
      .maybeSingle();
    if (error) {
      // Keep the profile we have: an empty one would ask for their name again.
      console.warn('Loading profile failed:', error.message);
      setFailed(true);
      return;
    }
    let next = (data as Profile | null) ?? null;

    // Keep the stored time zone in step with the phone, so "today" means the same thing on both.
    const tz = Localization.getCalendars()[0]?.timeZone;
    if (next && tz && next.timezone !== tz) {
      // Only once the server has it: one it refuses would leave the app and the server on different days.
      const { error: tzError } = await supabase.from('profiles').update({ timezone: tz }).eq('id', userId);
      if (!tzError) next = { ...next, timezone: tz };
    }
    setProfile(next);
    setProfileFor(userId);
    setFailed(false);
    if (next) supabase.rpc('ensure_my_days').then(() => undefined);
  }, [userId]);

  useEffect(() => {
    // An async load: state is only set once the request comes back.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshProfile();
    // Coming back may be in another time zone.
    return onReturn(refreshProfile);
  }, [refreshProfile]);

  const signOut = useCallback(async () => {
    await forgetPushToken();
    const { error } = await supabase.auth.signOut();
    if (error) {
      Alert.alert('Couldn’t sign you out', friendlyError(error));
      return;
    }
    setProfileFor(undefined);
    setFailed(false);
  }, []);

  const loaded = authLoaded && (session ? profileFor === userId : true);

  // Supabase keeps trying for half a minute before it gives up; don't leave them on the splash that long.
  useEffect(() => {
    if (loaded) return;
    const t = setTimeout(() => setFailed(true), 8000);
    return () => clearTimeout(t);
  }, [loaded]);

  return (
    <SessionContext.Provider
      value={{
        loaded,
        failed: failed && !loaded,
        retry: authLoaded ? refreshProfile : loadSession,
        session,
        profile: session && profileFor === userId ? profile : null,
        refreshProfile,
        signOut,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

export function useUserId(): string {
  const { session } = useSession();
  return session?.user.id ?? '';
}
