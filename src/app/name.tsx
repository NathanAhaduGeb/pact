import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, ErrorText, Screen, T } from '@/components/ui';
import { useSession } from '@/lib/session';
import { friendlyError, supabase } from '@/lib/supabase';
import { color, font, shadow } from '@/lib/theme';

// First run: what partners will see you as.
export default function Name() {
  const router = useRouter();
  const { session, refreshProfile, signOut } = useSession();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (clean.length < 2) {
      setError('Enter your name.');
      return;
    }
    setBusy(true);
    const { data, error: err } = await supabase
      .from('profiles')
      .update({ display_name: clean.slice(0, 40) })
      .eq('id', session?.user.id ?? '')
      .select('id');
    // An update that matches no row isn't an error to Supabase; without this the screen just comes back.
    if (err || !data?.length) {
      setBusy(false);
      setError(err ? friendlyError(err) : 'Couldn’t find your profile to save the name.');
      return;
    }
    await refreshProfile();
    router.replace('/invite');
  };

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingHorizontal: 4, paddingTop: 64, gap: 8 }}>
        <T weight="semibold" size={28}>What should friends call you?</T>
        <T tone={color.grey} style={{ lineHeight: 22 }}>This is the name they see next to your commitments.</T>
      </View>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Your name"
        placeholderTextColor={color.muted}
        autoCapitalize="words"
        textContentType="name"
        autoFocus
        onSubmitEditing={save}
        style={{ marginTop: 28, height: 56, borderRadius: 18, backgroundColor: color.card, paddingHorizontal: 18, ...font.semibold, fontSize: 18, color: color.ink, ...shadow.card }}
      />
      <View style={{ marginTop: 10 }}><ErrorText>{error}</ErrorText></View>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 6, paddingBottom: 8 }}>
        <Button label="Continue" busy={busy} onPress={save} />
        <Button label="Sign out" kind="quiet" height={44} onPress={signOut} />
      </View>
    </Screen>
  );
}
