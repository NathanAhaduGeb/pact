import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import * as Localization from 'expo-localization';
import { supabase } from './supabase';
import type { Profile } from './types';

interface SessionState {
  loaded: boolean;
  session: Session | null;
  profile: Profile | null;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const PENDING_INVITE_KEY = 'ldgr.pendingInvite';

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoaded(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;

  const refreshProfile = useCallback(async () => {
    if (!userId) {
      setProfile(null);
      setProfileLoaded(true);
      return;
    }
    const { data } = await supabase
      .from('profiles')
      .select('id, display_name, tone, timezone, has_payment_method, payouts_enabled')
      .eq('id', userId)
      .maybeSingle();
    let next = (data as Profile | null) ?? null;

    // Keep the stored time zone in step with the phone, so "today" means the same thing on both.
    const tz = Localization.getCalendars()[0]?.timeZone;
    if (next && tz && next.timezone !== tz) {
      await supabase.from('profiles').update({ timezone: tz }).eq('id', userId);
      next = { ...next, timezone: tz };
    }
    setProfile(next);
    setProfileLoaded(true);
    if (next) supabase.rpc('ensure_my_days').then(() => undefined);
  }, [userId]);

  useEffect(() => {
    setProfileLoaded(false);
    refreshProfile();
  }, [refreshProfile]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setProfile(null);
  }, []);

  const loaded = authLoaded && (session ? profileLoaded : true);

  return (
    <SessionContext.Provider value={{ loaded, session, profile, refreshProfile, signOut }}>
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
