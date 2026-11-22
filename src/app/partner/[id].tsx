import { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { BackIcon } from '@/components/icons';
import { Avatar, Button, Card, ErrorText, Label, Loading, Screen, T, TierWord } from '@/components/ui';
import { api, type PartnerHistoryRow, type PartnerSummary } from '@/lib/api';
import { firstName, isoDate, money, range, shortDate } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { color, font } from '@/lib/theme';
import { useLoad, useNow } from '@/lib/useLoad';

type DayState = 'kept' | 'moved' | 'missed' | 'none';

export default function Partner() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const me = useUserId();
  const now = useNow(30000);
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data } = useLoad<{ partner: PartnerSummary | null; history: PartnerHistoryRow[] }>(async () => {
    const [partners, history] = await Promise.all([api.partners(), api.partnerHistory(id)]);
    return { partner: partners.find((p) => p.id === id) ?? null, history };
  }, [id]);

  if (!data) return <Screen><Loading /></Screen>;
  if (!data.partner) {
    return (
      <Screen style={{ padding: 20 }}>
        <T tone={color.grey}>This person isn’t one of your partners any more.</T>
      </Screen>
    );
  }
  const p = data.partner;
  const name = firstName(p.display_name);
  const live = data.history.find((h) => h.status === 'open' && h.result === 'open' && now >= Date.parse(h.starts_at) && now < Date.parse(h.ends_at));

  // One square per day for the last 14 days.
  const days: { date: string; state: DayState }[] = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - (13 - i));
    const key = isoDate(d);
    const rows = data.history.filter((h) => h.local_date === key);
    const state: DayState = rows.some((r) => r.result === 'missed') ? 'missed'
      : rows.some((r) => r.status === 'moved') ? 'moved'
      : rows.some((r) => r.result === 'kept') ? 'kept' : 'none';
    return { date: key, state };
  });
  const resolved = data.history.filter((h) => h.result !== 'open');
  const keptCount = resolved.filter((h) => h.result === 'kept').length;
  const notes = data.history.filter((h) => h.note);

  const cheer = async (text: string) => {
    setError(null);
    const { error: err } = await supabase.rpc('send_cheer', { p_to: p.id, p_message: text, p_occurrence: live?.occurrence_id ?? null });
    if (err) setError(err.message);
    else {
      setSent(text);
      setMessage('');
    }
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ paddingHorizontal: 8, paddingTop: 4 }}>
        <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <BackIcon />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>
        <View style={{ paddingHorizontal: 16, paddingBottom: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={p.display_name} tone={p.tone} size={56} />
          <View style={{ gap: 3 }}>
            <T weight="semibold" size={28} style={{ letterSpacing: -0.6, lineHeight: 31 }}>{p.display_name}</T>
            <View style={{ paddingLeft: 1 }}><TierWord tier={p.stats.tier} size={13.5} weight="medium" /></View>
          </View>
        </View>

        {live ? (
          <Card style={{ marginHorizontal: 16, padding: 16, gap: 12 }}>
            <View style={{ gap: 4 }}>
              <T weight="semibold" size={12} tone={color.accent}>Happening now</T>
              <T weight="semibold" size={24} style={{ letterSpacing: -0.5 }}>{live.title}</T>
              <T size={13} tone={color.grey}>{range(live.starts_at, live.ends_at)}</T>
            </View>
            {live.stake_kind !== 'none' ? (
              <View style={{ backgroundColor: color.fill, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12, flexDirection: 'row', justifyContent: 'space-between' }}>
                <T size={13} weight="semibold">
                  {live.stake_kind === 'duel' ? (live.stake_partner === me ? 'Your duel' : 'A duel') : live.stake_kind === 'pot' && live.stake_partner === me ? `Your ${money(live.stake_cents)} is in the pot` : `${money(live.stake_cents)} on it`}
                </T>
                <T size={13}>{live.stake_kind === 'pot' && live.stake_partner === me ? 'You confirm it' : ''}</T>
              </View>
            ) : null}
            <Button label={sent ? `Sent: “${sent}”` : 'Send encouragement'} height={50} disabled={!!sent} onPress={() => cheer('You’ve got this.')} />
          </Card>
        ) : null}

        <View style={{ marginHorizontal: 16, marginTop: 20, gap: 10 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Label>Last two weeks</Label>
            <T size={13} tone={color.grey}>{keptCount} of {resolved.length} kept</T>
          </View>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            {days.map((d) => (
              <View
                key={d.date}
                accessibilityLabel={`${shortDate(new Date(d.date + 'T12:00:00'))}: ${d.state === 'none' ? 'nothing shared' : d.state}`}
                style={{
                  flex: 1,
                  aspectRatio: 1,
                  borderRadius: 4,
                  backgroundColor: d.state === 'kept' ? color.ink : d.state === 'moved' ? color.ring : d.state === 'none' ? color.track : 'transparent',
                  borderWidth: d.state === 'missed' ? 1.5 : 0,
                  borderColor: color.ink,
                }}
              />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 14 }}>
            <Legend swatch={{ backgroundColor: color.ink }} label="Kept" />
            <Legend swatch={{ backgroundColor: color.ring }} label="Moved" />
            <Legend swatch={{ borderWidth: 1.5, borderColor: color.ink }} label="Missed" />
          </View>
        </View>

        {notes.length > 0 ? (
          <View style={{ marginHorizontal: 16, marginTop: 20, gap: 10 }}>
            <Label>Notes</Label>
            {notes.slice(0, 6).map((n) => (
              <Card key={n.occurrence_id} style={{ paddingVertical: 14, paddingHorizontal: 16, gap: 4 }}>
                <T size={12} tone={color.grey}>{shortDate(new Date(n.starts_at))} · {n.status === 'moved' ? 'moved' : n.result} “{n.title}”</T>
                <T size={14} style={{ lineHeight: 20 }}>{n.note}</T>
              </Card>
            ))}
          </View>
        ) : null}
        <View style={{ paddingHorizontal: 20, paddingTop: 10 }}><ErrorText>{error}</ErrorText></View>
      </ScrollView>

      <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={message}
          onChangeText={setMessage}
          placeholder={`Message ${name}`}
          placeholderTextColor={color.muted}
          maxLength={280}
          returnKeyType="send"
          onSubmitEditing={() => message.trim() && cheer(message.trim())}
          style={{ flex: 1, height: 44, borderRadius: 22, backgroundColor: color.card, paddingHorizontal: 16, fontFamily: font.regular, fontSize: 15, color: color.ink, borderWidth: 1, borderColor: color.hairline }}
        />
      </View>
    </Screen>
  );
}

function Legend({ swatch, label }: { swatch: object; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <View style={[{ width: 10, height: 10, borderRadius: 3 }, swatch]} />
      <T size={12} tone={color.grey}>{label}</T>
    </View>
  );
}
