import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import Svg, { Path, Rect } from 'react-native-svg';
import { Button, ErrorText, Screen, T } from '@/components/ui';
import { Rock } from '@/components/rock';
import { WelcomeArt } from '@/components/WelcomeArt';
import { friendlyError, supabase, supabaseConfigured } from '@/lib/supabase';
import { color, headingFont } from '@/lib/theme';
import { PRIVACY_URL, TERMS_URL } from '@/lib/flags';

function AppleLogo() {
  return (
    <Svg width={16} height={19} viewBox="0 0 16 19">
      <Path d="M13.2 10.1c0-2.4 2-3.5 2-3.6-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.8-.8-3-.8C3.7 4.8 2.2 5.7 1.4 7.2-.3 10.1 1 14.4 2.6 16.7c.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.8-2.3.9-1.3 1.3-2.6 1.3-2.6s-2.4-1-2.4-4zM10.9 3.1c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1 .1 2.1-.5 2.7-1.3z" fill={color.paper} />
    </Svg>
  );
}

function GoogleLogo() {
  return (
    <Svg width={17} height={17} viewBox="0 0 18 18">
      <Path d="M17.6 9.2c0-.6-.1-1.2-.2-1.7H9v3.3h4.8c-.2 1.1-.8 2-1.8 2.6v2.2h2.9c1.7-1.6 2.7-3.9 2.7-6.4z" fill="#4285F4" />
      <Path d="M9 18c2.4 0 4.5-.8 5.9-2.2l-2.9-2.2c-.8.5-1.8.9-3 .9-2.3 0-4.3-1.6-5-3.7H1v2.3C2.5 16 5.5 18 9 18z" fill="#34A853" />
      <Path d="M4 10.8c-.2-.5-.3-1.1-.3-1.8s.1-1.2.3-1.8V4.9H1C.4 6.1 0 7.5 0 9s.4 2.9 1 4.1l3-2.3z" fill="#FBBC05" />
      <Path d="M9 3.6c1.3 0 2.5.5 3.4 1.3L15 2.4C13.5.9 11.4 0 9 0 5.5 0 2.5 2 1 4.9l3 2.3c.7-2.1 2.7-3.6 5-3.6z" fill="#EA4335" />
    </Svg>
  );
}

function MailIcon() {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18">
      <Rect x={2} y={4} width={14} height={10.5} rx={2} fill="none" stroke={color.ink} strokeWidth={1.6} />
      <Path d="M2.8 5l6.2 5 6.2-5" fill="none" stroke={color.ink} strokeWidth={1.6} strokeLinejoin="round" />
    </Svg>
  );
}

export default function Welcome() {
  const router = useRouter();
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [busy, setBusy] = useState<'apple' | 'google' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS === 'ios') AppleAuthentication.isAvailableAsync().then(setAppleAvailable);
  }, []);

  const withApple = async () => {
    setError(null);
    setBusy('apple');
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      });
      if (!credential.identityToken) throw new Error('Apple didn’t return a sign-in token.');
      const { data, error: err } = await supabase.auth.signInWithIdToken({ provider: 'apple', token: credential.identityToken });
      if (err) throw err;
      // Apple only shares the name the first time, so keep it.
      const name = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(' ');
      if (name && data.user) await supabase.from('profiles').update({ display_name: name.slice(0, 40) }).eq('id', data.user.id);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== 'ERR_REQUEST_CANCELED') setError(friendlyError(e, 'Couldn’t sign in with Apple. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const withGoogle = async () => {
    setError(null);
    setBusy('google');
    try {
      const redirectTo = Linking.createURL('auth-callback');
      const { data, error: err } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo, skipBrowserRedirect: true },
      });
      if (err || !data.url) throw err ?? new Error('Couldn’t reach Google.');
      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type !== 'success') return;
      const code = new URL(result.url).searchParams.get('code');
      if (!code) throw new Error('Google sign-in didn’t finish. Try again.');
      const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
      if (exchangeError) throw exchangeError;
    } catch (e) {
      setError(friendlyError(e, 'Couldn’t sign in with Google. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 24 }}>
      <View style={{ alignItems: 'center', paddingTop: 64 }}>
        {/* The logo lockup: the rock, then "pact" in Raleway. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }} accessible accessibilityRole="header" accessibilityLabel="pact">
          <View style={{ marginTop: 14 }}><Rock width={74} /></View>
          <T size={68} style={{ ...headingFont, letterSpacing: -1.5, lineHeight: 80 }}>pact</T>
        </View>
        <View style={{ marginTop: 72 }}><WelcomeArt /></View>
        <T weight="medium" size={16} tone={color.grey} style={{ marginTop: 4, letterSpacing: -0.1, textAlign: 'center' }}>Accountability made easy.</T>
      </View>

      <View style={{ flex: 1 }} />

      {!supabaseConfigured ? (
        <ErrorText>Add your Supabase keys to .env.local (see README) to sign in.</ErrorText>
      ) : null}
      <View style={{ gap: 10, marginTop: 8 }}>
        {appleAvailable ? (
          <Button label="Continue with Apple" height={52} icon={<AppleLogo />} busy={busy === 'apple'} onPress={withApple} style={{ borderRadius: 14, shadowOpacity: 0, elevation: 0, backgroundColor: color.ink }} />
        ) : null}
        <Button
          label="Continue with Google"
          kind="secondary"
          icon={<GoogleLogo />}
          busy={busy === 'google'}
          onPress={withGoogle}
          height={52}
          style={{ backgroundColor: color.card, borderWidth: 1, borderColor: color.outline, borderRadius: 14 }}
        />
        <Button
          label="Continue with email"
          kind="secondary"
          icon={<MailIcon />}
          onPress={() => router.push('/sign-in')}
          height={52}
          style={{ backgroundColor: color.card, borderWidth: 1, borderColor: color.outline, borderRadius: 14 }}
        />
        <ErrorText>{error}</ErrorText>
      </View>
      <T size={13} tone={color.grey} style={{ textAlign: 'center', marginTop: 18, marginBottom: 8, lineHeight: 19 }}>
        By continuing you agree to the{' '}
        <T size={13} weight="medium" accessibilityRole="link" onPress={() => TERMS_URL && WebBrowser.openBrowserAsync(TERMS_URL)}>Terms</T> and{' '}
        <T size={13} weight="medium" accessibilityRole="link" onPress={() => PRIVACY_URL && WebBrowser.openBrowserAsync(PRIVACY_URL)}>Privacy Policy</T>.
      </T>
    </Screen>
  );
}
