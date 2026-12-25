import { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Field } from '@/components/form';
import { Button, Chip, ErrorText, InfoPanel, Loading, Screen, T } from '@/components/ui';
import { api, type PartnerSummary } from '@/lib/api';
import { firstName } from '@/lib/format';
import { friendlyError, supabase } from '@/lib/supabase';
import { color, font, shadow } from '@/lib/theme';
import { useLoad } from '@/lib/useLoad';

const NAMES = ['Study circle', 'Gym crew', 'Roommates'];

export default function NewCircle() {
  const router = useRouter();
  const { data: partners, error: loadError, reload } = useLoad<PartnerSummary[]>(() => api.partners(), []);
  const [name, setName] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string) => setMembers((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));

  const create = async () => {
    setError(null);
    if (!name.trim()) return setError('Give the circle a name.');
    if (members.length === 0) return setError('Pick at least one friend.');
    setBusy(true);
    const { data, error: err } = await supabase.rpc('create_circle', { p_name: name.trim(), p_members: members });
    setBusy(false);
    if (err) return setError(friendlyError(err));
    router.replace({ pathname: '/circle/[id]', params: { id: data as string } });
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ paddingTop: 20, paddingHorizontal: 16, paddingBottom: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Pressable onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center', width: 64 }}>
          <T weight="medium" tone={color.grey}>Cancel</T>
        </Pressable>
        <T weight="semibold" size={17}>New circle</T>
        <View style={{ width: 64 }} />
      </View>

      {!partners ? (loadError ? <View style={{ padding: 16 }}><ErrorText onRetry={reload}>{loadError}</ErrorText></View> : <Loading />) : (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 24, gap: 18 }} keyboardShouldPersistTaps="handled">
          <Field label="Name">
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Study circle"
              placeholderTextColor={color.muted}
              maxLength={40}
              returnKeyType="done"
              style={{ height: 52, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 16, ...font.semibold, fontSize: 17, color: color.ink, ...shadow.card }}
            />
            {!name ? (
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                {NAMES.map((n) => <Chip key={n} label={n} on={false} onPress={() => setName(n)} />)}
              </View>
            ) : null}
          </Field>

          <Field label="Who’s in it">
            {partners.length === 0 ? (
              <Pressable onPress={() => router.push('/invite')}>
                <T tone={color.grey}>Circles are made from your friends. <T weight="semibold">Invite someone</T></T>
              </Pressable>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {partners.map((p) => (
                  <Chip key={p.id} label={firstName(p.display_name)} on={members.includes(p.id)} onPress={() => toggle(p.id)} />
                ))}
              </View>
            )}
          </Field>

          <InfoPanel text="Share a commitment with the circle and everyone in it sees it, and is told when you keep or miss it. People in a circle see each other’s names and badges. Anyone can leave whenever they like." />
        </ScrollView>
      )}

      <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 10 }}>
        <ErrorText>{error}</ErrorText>
        <Button label="Start circle" busy={busy} disabled={!partners || partners.length === 0} onPress={create} />
      </View>
    </Screen>
  );
}
