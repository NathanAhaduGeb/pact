import { useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { BackIcon, PlusIcon } from '@/components/icons';
import { ResultMark } from '@/components/marks';
import { Sheet } from '@/components/Sheet';
import { Avatar, Button, Card, Chip, ErrorText, Label, Loading, Row, Screen, T, TierWord } from '@/components/ui';
import { api, type CircleDetail, type PartnerSummary } from '@/lib/api';
import { firstName, range } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { friendlyError, supabase } from '@/lib/supabase';
import { color, font } from '@/lib/theme';
import { useLoad, useNow } from '@/lib/useLoad';

export default function Circle() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const me = useUserId();
  const now = useNow(30000);
  const [sheet, setSheet] = useState<'add' | 'rename' | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data, error: loadError, reload } = useLoad<{ circle: CircleDetail | null; partners: PartnerSummary[] }>(async () => {
    const [circle, partners] = await Promise.all([api.circle(id), api.partners()]);
    return { circle, partners };
  }, [id]);

  if (!data) {
    return (
      <Screen>
        <Header onBack={() => router.back()} />
        {loadError ? <View style={{ padding: 16 }}><ErrorText onRetry={reload}>{loadError}</ErrorText></View> : <Loading />}
      </Screen>
    );
  }
  const ci = data.circle;
  if (!ci) {
    return (
      <Screen>
        <Header onBack={() => router.back()} />
        <T tone={color.grey} style={{ padding: 20 }}>You’re not in this circle any more.</T>
      </Screen>
    );
  }
  const owner = ci.members.find((m) => m.is_owner);
  const memberIds = new Set(ci.members.map((m) => m.id));
  const addable = data.partners.filter((p) => !memberIds.has(p.id));

  const run = async (fn: string, args: Record<string, unknown>, after?: () => void) => {
    setError(null);
    setBusy(true);
    const { error: err } = await supabase.rpc(fn, args);
    setBusy(false);
    if (err) {
      setError(friendlyError(err));
      return false;
    }
    after?.();
    reload();
    return true;
  };

  const closeSheet = () => {
    setSheet(null);
    setError(null);
  };

  const remove = (uid: string, name: string) =>
    Alert.alert(`Take ${firstName(name)} out?`, `They’ll stop seeing what’s shared here, and their commitments stop being shared with the circle.`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Take out', style: 'destructive', onPress: () => run('remove_circle_member', { p_circle: ci.id, p_user: uid }) },
    ]);

  const leave = () =>
    Alert.alert(`Leave ${ci.name}?`, 'You’ll stop seeing what’s shared here, and your commitments stop being shared with it.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => run('remove_circle_member', { p_circle: ci.id, p_user: me }, () => router.back()) },
    ]);

  const deleteCircle = () =>
    Alert.alert(`Delete ${ci.name}?`, 'Everyone is taken out and nothing is shared with it any more. Commitments themselves are kept.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => run('delete_circle', { p_circle: ci.id }, () => router.back()) },
    ]);

  return (
    <Screen edges={['top', 'bottom']}>
      <Header onBack={() => router.back()} onMessages={() => router.push({ pathname: '/chat/[id]', params: { id: ci.id, circle: '1' } })} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ paddingHorizontal: 20, paddingBottom: 18, gap: 4 }}>
          <T weight="semibold" size={28} style={{ letterSpacing: -0.6, lineHeight: 33 }}>{ci.name}</T>
          <T size={13.5} tone={color.grey}>
            {ci.members.length} {ci.members.length === 1 ? 'person' : 'people'} · {ci.mine ? 'you started it' : `started by ${firstName(owner?.display_name ?? '')}`}
          </T>
        </View>

        <View style={{ marginHorizontal: 16, gap: 10 }}>
          <Label>Today</Label>
          {ci.today.length === 0 ? (
            <Card style={{ padding: 18, gap: 4 }}>
              <T weight="semibold">Nothing shared here today</T>
              <T tone={color.grey} style={{ lineHeight: 21 }}>Commit to something and pick {ci.name} under Who sees it.</T>
            </Card>
          ) : (
            <Card>
              {ci.today.map((it, i) => {
                const live = it.status === 'open' && it.result === 'open' && now >= Date.parse(it.starts_at) && now < Date.parse(it.ends_at);
                const mark = it.status === 'moved' ? 'moved' : it.result === 'claimed' ? 'waiting' : it.result;
                return (
                  <Row key={it.occurrence_id} first={i === 0} onPress={() => router.push({ pathname: '/commitment/[id]', params: { id: it.occurrence_id } })}>
                    <Avatar name={it.owner_name} tone={it.tone} size={40} ring={live ? 'story' : 'none'} gapColor={color.card} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <T weight="semibold" numberOfLines={1}>{it.title}</T>
                      <T size={13} tone={live ? color.accent : color.grey} weight={live ? 'medium' : 'regular'}>
                        {it.owner === me ? 'You' : firstName(it.owner_name)} · {live ? 'happening now' : it.result === 'claimed' ? 'waiting for confirmation' : range(it.starts_at, it.ends_at)}
                      </T>
                    </View>
                    <ResultMark kind={mark} size={24} />
                  </Row>
                );
              })}
            </Card>
          )}
        </View>

        <View style={{ marginHorizontal: 16, marginTop: 22, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Label>People</Label>
            {ci.mine && addable.length > 0 ? (
              <Pressable onPress={() => { setPicked([]); setError(null); setSheet('add'); }} style={{ height: 32, paddingHorizontal: 14, borderRadius: 16, backgroundColor: color.fill, justifyContent: 'center' }}>
                <T weight="semibold" size={13}>Add people</T>
              </Pressable>
            ) : null}
          </View>
          <Card>
            {ci.members.map((m, i) => (
              <Row
                key={m.id}
                first={i === 0}
                onPress={m.id !== me && m.is_partner ? () => router.push({ pathname: '/partner/[id]', params: { id: m.id } }) : undefined}
              >
                <Avatar name={m.display_name} tone={m.tone} size={40} ring={m.live ? 'story' : 'none'} gapColor={color.card} />
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <T weight="semibold">{m.id === me ? 'You' : m.display_name}</T>
                    <TierWord tier={m.tier} size={12} />
                  </View>
                  <T size={13} tone={m.live ? color.accent : color.grey} weight={m.live ? 'medium' : 'regular'} numberOfLines={1}>
                    {m.live ? `On “${m.live}” now` : m.is_owner ? 'Started the circle' : m.is_partner || m.id === me ? 'In the circle' : 'Through the circle'}
                  </T>
                </View>
                {ci.mine && !m.is_owner ? (
                  <Pressable accessibilityLabel={`Take ${m.display_name} out`} onPress={() => remove(m.id, m.display_name)} hitSlop={8} style={{ height: 32, paddingHorizontal: 12, borderRadius: 16, justifyContent: 'center' }}>
                    <T weight="medium" size={13} tone={color.grey}>Remove</T>
                  </Pressable>
                ) : null}
              </Row>
            ))}
          </Card>
        </View>

        <View style={{ marginHorizontal: 16, marginTop: 22, gap: 10 }}>
          <Button label="Commit to this circle" height={50} icon={<PlusIcon />} onPress={() => router.push({ pathname: '/commitment/new', params: { circle: ci.id } })} />
          {ci.mine ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button label="Rename" kind="secondary" height={46} style={{ flex: 1 }} onPress={() => { setNewName(ci.name); setError(null); setSheet('rename'); }} />
              <Button label="Delete circle" kind="quiet" height={46} style={{ flex: 1 }} onPress={deleteCircle} />
            </View>
          ) : (
            <Button label="Leave circle" kind="secondary" height={46} onPress={leave} />
          )}
          <ErrorText>{sheet ? null : error}</ErrorText>
        </View>
      </ScrollView>

      <Sheet open={sheet === 'add'} onClose={closeSheet} title={`Add to ${ci.name}`}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {addable.map((p) => (
            <Chip key={p.id} label={firstName(p.display_name)} on={picked.includes(p.id)} onPress={() => setPicked((x) => (x.includes(p.id) ? x.filter((y) => y !== p.id) : [...x, p.id]))} />
          ))}
        </View>
        <T size={13} tone={color.grey} style={{ paddingHorizontal: 4, lineHeight: 19 }}>They’ll be told, and they can leave whenever they like.</T>
        <ErrorText>{error}</ErrorText>
        <Button label="Add" height={50} busy={busy} disabled={picked.length === 0} onPress={() => run('add_circle_members', { p_circle: ci.id, p_members: picked }, () => setSheet(null))} />
      </Sheet>

      <Sheet open={sheet === 'rename'} onClose={closeSheet} title="Rename circle">
        <TextInput
          value={newName}
          onChangeText={setNewName}
          maxLength={40}
          autoFocus
          style={{ height: 52, borderRadius: 14, backgroundColor: color.fill, paddingHorizontal: 16, ...font.semibold, fontSize: 17, color: color.ink }}
        />
        <ErrorText>{error}</ErrorText>
        <Button label="Save" height={50} busy={busy} disabled={!newName.trim()} onPress={() => run('rename_circle', { p_circle: ci.id, p_name: newName.trim() }, () => setSheet(null))} />
      </Sheet>
    </Screen>
  );
}

function Header({ onBack, onMessages }: { onBack: () => void; onMessages?: () => void }) {
  return (
    <View style={{ paddingHorizontal: 8, paddingTop: 4, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <Pressable accessibilityLabel="Back" onPress={onBack} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <BackIcon />
      </Pressable>
      {onMessages ? (
        <Pressable onPress={onMessages} style={{ height: 32, paddingHorizontal: 14, marginRight: 8, borderRadius: 16, backgroundColor: color.fill, justifyContent: 'center' }}>
          <T weight="semibold" size={13}>Messages</T>
        </Pressable>
      ) : null}
    </View>
  );
}
