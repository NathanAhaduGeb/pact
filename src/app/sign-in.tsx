import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BackIcon } from '@/components/icons';
import { Button, ErrorText, Screen, T } from '@/components/ui';
import { DEMO_EMAIL } from '@/lib/flags';
import { friendlyError, supabase } from '@/lib/supabase';
import { color, font, shadow } from '@/lib/theme';

const inputStyle = {
  height: 56,
  borderRadius: 18,
  backgroundColor: color.card,
  paddingHorizontal: 18,
  ...font.medium,
  fontSize: 17,
  color: color.ink,
  ...shadow.card,
};

// Email sign-in with a 6-digit code (no passwords), except the demo account, which uses one.
export default function SignIn() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false);
  const demo = email.trim().toLowerCase() === DEMO_EMAIL;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    const address = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(address)) {
      setError('Enter your email address.');
      return;
    }
    setError(null);
    if (demo) {
      setSent(true); // straight to the password; no code is sent
      return;
    }
    setBusy(true);
    const { error: err } = await supabase.auth.signInWithOtp({ email: address, options: { shouldCreateUser: true } });
    setBusy(false);
    if (err) setError(friendlyError(err, 'Couldn’t send a code to that address. Check it and try again.'));
    else setSent(true);
  };

  const verify = async () => {
    if (demo) {
      setBusy(true);
      setError(null);
      const { error: err } = await supabase.auth.signInWithPassword({ email: DEMO_EMAIL, password });
      setBusy(false);
      if (err) setError(friendlyError(err, 'That password didn’t work.'));
      return;
    }
    if (code.trim().length < 6) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (err) setError(friendlyError(err, 'That code didn’t work. Check it, or send a new one.'));
  };

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={{ width: 44, height: 44, justifyContent: 'center', marginTop: 8 }}>
        <BackIcon />
      </Pressable>
      <View style={{ paddingHorizontal: 4, paddingTop: 16, gap: 8 }}>
        <T weight="semibold" size={28}>{sent ? (demo ? 'Enter the password' : 'Check your email') : 'Continue with email'}</T>
        <T tone={color.grey} style={{ lineHeight: 22 }}>
          {sent ? (demo ? 'This is the demo account.' : `We sent a 6-digit code to ${email.trim()}.`) : 'We’ll email you a code. No password to remember.'}
        </T>
      </View>
      <View style={{ marginTop: 28, gap: 12 }}>
        {!sent ? (
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="name@example.com"
            placeholderTextColor={color.muted}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            autoFocus
            onSubmitEditing={send}
            style={inputStyle}
          />
        ) : demo ? (
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Password"
            placeholderTextColor={color.muted}
            secureTextEntry
            autoCapitalize="none"
            textContentType="password"
            autoFocus
            onSubmitEditing={verify}
            style={inputStyle}
          />
        ) : (
          <TextInput
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
            placeholder="123456"
            placeholderTextColor={color.muted}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            autoFocus
            onSubmitEditing={verify}
            style={[inputStyle, { letterSpacing: 6, textAlign: 'center', fontSize: 22 }]}
          />
        )}
        <ErrorText>{error}</ErrorText>
      </View>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 10, paddingBottom: 8 }}>
        <Button label={sent ? 'Sign in' : 'Send code'} busy={busy} onPress={sent ? verify : send} style={{ backgroundColor: color.ink }} />
        {sent ? <Button label="Use a different email" kind="quiet" height={44} onPress={() => { setSent(false); setCode(''); setPassword(''); }} /> : null}
      </View>
    </Screen>
  );
}
