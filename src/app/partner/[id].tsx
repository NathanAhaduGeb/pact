import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { BackIcon } from '@/components/icons';
import { Avatar, Button, Card, ErrorText, Label, Loading, Screen, T, TierWord } from '@/components/ui';
import { MessagePhoto } from '@/components/MessagePhoto';
import { SafetySheet } from '@/components/SafetySheet';
import { api, type Message, type PartnerHistoryRow, type PartnerSummary } from '@/lib/api';
import { clock, dayLabel, firstName, isoDate, money, range, shortDate } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { friendlyError, supabase } from '@/lib/supabase';
import { color } from '@/lib/theme';
import { useLoad, useNow } from '@/lib/useLoad';

type DayState = 'kept' | 'moved' | 'missed' | 'none';

export default function Partner() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const me = useUserId();
  const now = useNow(30000);
  const [sent, setSent] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data, error: loadError, reload } = useLoad<{ partner: PartnerSummary | null; history: PartnerHistoryRow[]; messages: Message[] }>(async () => {
    const [partners, history, messages] = await Promise.all([
      api.partners(),
      api.partnerHistory(id),
      // A preview only: if messages can't load, the rest of the page still shows.
      api.messages(me, id, null).catch(() => [] as Message[]),
    ]);
    return { partner: partners.find((p) => p.id === id) ?? null, history, messages };
  }, [id, me]);

  if (!data) return <Screen>{loadError ? <View style={{ padding: 16 }}><ErrorText onRetry={reload}>{loadError}</ErrorText></View> : <Loading />}</Screen>;
  if (!data.partner) {
    return (
      <Screen style={{ padding: 20 }}>
        <T tone={color.grey}>This person isn’t one of your friends any more.</T>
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
  // Settled only: a check-in still waiting for confirmation isn't kept or missed yet.
  const resolved = data.history.filter((h) => h.result === 'kept' || h.result === 'missed');
  const keptCount = resolved.filter((h) => h.result === 'kept').length;
  const notes = data.history.filter((h) => h.note);

  // A reply to what they're on now, so it lands in your messages with them (and doesn't use up the 3).
  const cheer = async (text: string) => {
    if (!live) return;
    setError(null);
    const { error: err } = await supabase.rpc('send_message', { p_with: p.id, p_circle: null, p_body: text, p_occurrence: live.occurrence_id });
    if (err) setError(friendlyError(err));
    else {
      setSent(text);
      reload();
    }
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ paddingHorizontal: 8, paddingTop: 4, flexDirection: 'row', justifyContent: 'space-between' }}>
        <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <BackIcon />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityHint="Report, remove or block" onPress={() => setMore(true)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
          <T weight="medium" tone={color.grey}>More</T>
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
              <T weight="semibold" size={22} style={{ letterSpacing: -0.5, lineHeight: 26 }}>{live.title}</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                <T size={13} tone={color.grey}>{range(live.starts_at, live.ends_at)}</T>
                <T size={13} tone={color.grey}>{` · ${startedAgo(now - Date.parse(live.starts_at))}`}</T>
              </View>
            </View>
            {live.stake_kind !== 'none' ? (
              <View style={{ paddingTop: 12, borderTopWidth: 0.5, borderTopColor: color.hairline, alignItems: 'center' }}>
                <T size={13} tone={color.soft} style={{ textAlign: 'center' }}>
                  {live.stake_kind === 'duel' ? (live.stake_partner === me ? 'Your duel' : 'A duel') : live.stake_kind === 'pot' && live.stake_partner === me ? `Your ${money(live.stake_cents)} is on it` : live.stake_kind === 'pot' ? `${money(live.stake_cents * 2)} pot on it` : `${money(live.stake_cents)} on it`}
                </T>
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
                  backgroundColor: d.state === 'kept' ? color.solid : d.state === 'moved' ? color.ring : d.state === 'none' ? color.track : 'transparent',
                  borderWidth: d.state === 'missed' ? 1.5 : 0,
                  borderColor: color.solid,
                }}
              />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 14 }}>
            <Legend swatch={{ backgroundColor: color.solid }} label="Kept" />
            <Legend swatch={{ backgroundColor: color.ring }} label="Moved" />
            <Legend swatch={{ borderWidth: 1.5, borderColor: color.solid }} label="Missed" />
          </View>
        </View>

        {data.messages.length > 0 ? (
          <View style={{ marginHorizontal: 16, marginTop: 20, gap: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Label>Messages</Label>
              <Pressable hitSlop={10} onPress={() => router.push({ pathname: '/chat/[id]', params: { id: p.id } })}>
                <T size={13} weight="semibold" tone={color.grey}>See all</T>
              </Pressable>
            </View>
            {/* The last three, oldest first, like the end of the conversation. */}
            <Pressable onPress={() => router.push({ pathname: '/chat/[id]', params: { id: p.id } })} style={({ pressed }) => ({ gap: 6, opacity: pressed ? 0.7 : 1 })}>
              {data.messages.slice(0, 3).reverse().map((m) => <MiniBubble key={m.id} m={m} mine={m.sender === me} />)}
              <T size={11} tone={color.muted} style={{ alignSelf: data.messages[0].sender === me ? 'flex-end' : 'flex-start', marginHorizontal: 6 }}>
                {dayLabel(data.messages[0].created_at)} · {clock(new Date(data.messages[0].created_at))}
              </T>
            </Pressable>
          </View>
        ) : null}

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
      </ScrollView>

      {/* "Send encouragement" errors, just above the message box. */}
      <ErrorText style={{ marginHorizontal: 16, marginTop: 8 }}>{error}</ErrorText>
      {/* Looks like a message box; opens your messages with them. */}
      <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/chat/[id]', params: { id: p.id } })}
          style={({ pressed }) => ({ height: 44, borderRadius: 22, backgroundColor: color.card, paddingHorizontal: 16, justifyContent: 'center', borderWidth: 1, borderColor: color.hairline, opacity: pressed ? 0.7 : 1 })}
        >
          <T tone={color.muted}>Message {name}</T>
        </Pressable>
      </View>
      <SafetySheet target={more ? { id: p.id, name: p.display_name, friend: true } : null} onClose={() => setMore(false)} onGone={() => router.back()} />
    </Screen>
  );
}

// A message as it looks in the conversation, smaller, for the preview on this page.
function MiniBubble({ m, mine }: { m: Message; mine: boolean }) {
  return (
    <View
      style={{
        alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '80%', gap: 3,
        paddingVertical: 8, paddingHorizontal: 13, borderRadius: 17,
        backgroundColor: mine ? color.track : color.card,
        borderWidth: mine ? 0 : StyleSheet.hairlineWidth, borderColor: color.hairline,
      }}
    >
      {m.task_title ? (
        <View style={{ borderLeftWidth: 2, borderLeftColor: color.ring, paddingLeft: 7 }}>
          <T size={12} weight="medium" tone={color.grey} numberOfLines={1}>{m.task_title}</T>
        </View>
      ) : null}
      {m.image_path ? <View style={{ marginHorizontal: -7, marginTop: 1 }}><MessagePhoto m={m} width={140} radius={11} /></View> : null}
      {m.body ? <T size={14} tone={color.messageInk} numberOfLines={3} style={{ lineHeight: 19 }}>{m.body}</T> : null}
    </View>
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

function startedAgo(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return 'just started';
  if (min < 60) return `started ${min} min ago`;
  const h = Math.floor(min / 60);
  return `started ${h} hr${h === 1 ? '' : 's'} ago`;
}
