import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Avatar, Button, ErrorText, Loading, Screen, T } from '@/components/ui';
import { firstName } from '@/lib/format';
import { PENDING_INVITE_KEY, useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { color, type Tone } from '@/lib/theme';
import { useLoad } from '@/lib/useLoad';

// Opening someone's invite link.
export default function AcceptInvite() {
  const { code = '' } = useLocalSearchParams<{ code?: string }>();
  const router = useRouter();
  const { session, profile } = useSession();
  const signedIn = !!session && !!profile?.display_name?.trim();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data, loading } = useLoad<{ inviter: string; tone: Tone; accepted: boolean } | null>(async () => {
    if (!signedIn) return null;
    const { data: preview } = await supabase.rpc('invite_preview', { p_code: code });
    return (preview as { inviter: string; tone: Tone; accepted: boolean } | null) ?? null;
  }, [code, signedIn]);

  const accept = async () => {
    setBusy(true);
    setError(null);
    const { data: inviterId, error: err } = await supabase.rpc('accept_invite', { p_code: code });
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    router.replace({ pathname: '/partner/[id]', params: { id: inviterId as string } });
  };

  const signInFirst = () => {
    localStorage.setItem(PENDING_INVITE_KEY, code);
    router.replace('/welcome');
  };

  if (signedIn && loading) return <Screen><Loading /></Screen>;

  const name = data ? firstName(data.inviter) : null;
  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 }}>
        {data ? <Avatar name={data.inviter} tone={data.tone} size={72} /> : null}
        <T weight="semibold" size={26} style={{ textAlign: 'center', letterSpacing: -0.5 }}>
          {name ? `${name} wants you to hold them to it` : 'You’ve been invited to ledger'}
        </T>
        <T tone={color.grey} style={{ textAlign: 'center', lineHeight: 22, paddingHorizontal: 12 }}>
          {signedIn
            ? 'Partners see the commitments each other choose to share, and whether they were kept.'
            : 'Sign in first, then you’ll be brought back here to accept.'}
        </T>
        {signedIn && !data ? <ErrorText>That invite link isn’t valid.</ErrorText> : null}
        <ErrorText>{error}</ErrorText>
      </View>
      <View style={{ gap: 10, paddingBottom: 8 }}>
        {signedIn ? (
          <Button label={`Accept${name ? ` ${name}` : ''}`} busy={busy} disabled={!data || data.accepted} onPress={accept} />
        ) : (
          <Button label="Sign in to accept" onPress={signInFirst} />
        )}
        <Button label="Not now" kind="quiet" height={44} onPress={() => router.replace('/')} />
      </View>
    </Screen>
  );
}
