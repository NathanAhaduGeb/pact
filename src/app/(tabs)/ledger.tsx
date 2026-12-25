import { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { ResultMark } from '@/components/marks';
import { Sheet } from '@/components/Sheet';
import { Avatar, Button, Card, ErrorText, Loading, Screen, T } from '@/components/ui';
import { api, type CircleWeek, type HistoryRow } from '@/lib/api';
import { clock, firstName, fromIso, isoDate, longDate, money, shortDate } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { friendlyError, supabase } from '@/lib/supabase';
import { color, font, tierColor, type Tier, headingFont } from '@/lib/theme';
import type { Stats } from '@/lib/types';
import { useLoad } from '@/lib/useLoad';

const TIERS: Tier[] = ['Flaky', 'Steady', 'Solid', 'Ironclad'];

export default function Ledger() {
  const router = useRouter();
  // How far back the list goes: 14 days, then 28, then everything (null).
  const [days, setDays] = useState<number | null>(14);
  const me = useUserId();
  // The circle whose words are being written, and the draft.
  const [writing, setWriting] = useState<CircleWeek | null>(null);
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [wordsError, setWordsError] = useState<string | null>(null);
  // Only the days on show come down; "Show more" asks for the next ones.
  const since = days === null ? null : daysAgo(days - 1);
  const { data, error, reload } = useLoad<{ stats: Stats; history: { rows: HistoryRow[]; older: boolean }; circles: CircleWeek[] }>(async () => {
    const [stats, history, circles] = await Promise.all([
      api.stats(),
      api.history(since),
      // Its own part of the page: if it can't load, the rest still shows.
      api.circleWeeks().catch(() => [] as CircleWeek[]),
    ]);
    return { stats, history, circles };
  }, [since]);

  const openWords = (ci: CircleWeek) => {
    setWords(ci.words ?? '');
    setWordsError(null);
    setWriting(ci);
  };

  const saveWords = async (text: string) => {
    if (!writing) return;
    setBusy(true);
    setWordsError(null);
    const { error: err } = await supabase.rpc('set_circle_words', { p_circle: writing.id, p_words: text.trim() });
    setBusy(false);
    if (err) {
      setWordsError(friendlyError(err));
      return;
    }
    setWriting(null);
    reload();
  };

  if (!data) {
    return (
      <Screen>
        {error ? <View style={{ padding: 16 }}><ErrorText onRetry={reload}>{error}</ErrorText></View> : <Loading />}
      </Screen>
    );
  }
  const { stats } = data;
  const pct = stats.kept_pct;
  const shown = data.history.rows;
  const hidden = data.history.older;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
        <View style={{ paddingTop: 14, paddingLeft: 20, paddingRight: 16, gap: 2 }}>
          <T size={13} tone={color.grey}>Last 30 days</T>
          <T weight="semibold" size={34} style={{ ...headingFont, letterSpacing: -0.8, lineHeight: 38 }}>Ledger</T>
        </View>

        <Card style={{ marginHorizontal: 16, marginTop: 18, paddingTop: 28, paddingHorizontal: 20, paddingBottom: 18, gap: 18 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <T weight="medium" size={48} style={{ letterSpacing: -1.6, lineHeight: 52, fontVariant: ['tabular-nums'] }}>{pct === null ? '—' : `${pct}%`}</T>
              <T size={13} tone={color.grey}>kept</T>
            </View>
            {stats.next_tier && stats.next_threshold ? (
              <T size={13} tone={color.grey} style={{ textAlign: 'right', lineHeight: 18 }}>
                {stats.next_tier} at <T size={13} weight="semibold">{stats.next_threshold}%</T>
              </T>
            ) : null}
          </View>

          <View style={{ gap: 8 }}>
            <View style={{ height: 8, justifyContent: 'center', marginVertical: 2 }}>
              <LinearGradient
                colors={['#E2DBD0', '#B9B4AC', '#75716B', '#111111']}
                locations={[0, 0.3, 0.62, 1]}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={{ height: 8, borderRadius: 4 }}
              />
              {pct !== null ? (
                <View
                  accessibilityLabel={`${pct}% kept, ${stats.tier}`}
                  style={{ position: 'absolute', left: `${barPosition(pct)}%`, marginLeft: -8, width: 16, height: 16, borderRadius: 8, backgroundColor: color.card, borderWidth: 2, borderColor: color.ink }}
                />
              ) : null}
            </View>
            <View style={{ flexDirection: 'row' }}>
              {TIERS.map((t) => (
                <T key={t} size={11} weight={t === stats.tier ? 'semibold' : 'medium'} tone={t === stats.tier ? tierColor[t] : color.muted} style={{ flex: 1 }}>{t}</T>
              ))}
            </View>
          </View>

          <View style={{ flexDirection: 'row', paddingTop: 16, borderTopWidth: 0.5, borderTopColor: color.hairline }}>
            <Stat value={String(stats.commitments)} label="commitments" />
            <Stat value={String(stats.streak)} label="day streak" />
            <Stat value={money(stats.money_cents, { sign: true })} label="this month" />
          </View>
        </Card>

        {data.circles.length > 0 ? (
          <View style={{ marginHorizontal: 16, marginTop: 22, gap: 10 }}>
            {data.circles.map((ci) => <CircleWeekCard key={ci.id} ci={ci} me={me} onWrite={() => openWords(ci)} />)}
          </View>
        ) : null}

        <View style={{ marginHorizontal: 16, marginTop: 22, gap: 18 }}>
          {shown.length === 0 && !hidden ? (
            <Card style={{ padding: 18 }}><T tone={color.grey}>Your kept, moved and missed commitments show up here.</T></Card>
          ) : shown.length === 0 ? (
            <T tone={color.grey} style={{ paddingHorizontal: 4 }}>Nothing in the last {days} days.</T>
          ) : byDay(shown).map((day) => (
            <View key={day.date} style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: 4 }}>
                <T weight="semibold">{dayHeading(day.date)}</T>
                {tally(day.rows) ? <T size={13} tone={color.grey} style={{ fontVariant: ['tabular-nums'] }}>{tally(day.rows)}</T> : null}
              </View>
              <Card style={{ overflow: 'hidden' }}>
              {day.rows.map((row, i) => {
                const kind = row.status === 'moved' ? 'moved' : row.result === 'kept' ? 'kept' : row.result === 'claimed' ? 'waiting' : 'missed';
                const s = row.stake;
                let right = '';
                if (s?.status === 'captured') right = money(-s.amount_cents, { sign: true });
                else if (s?.status === 'refunded') right = 'Refunded';
                return (
                  <Pressable
                    key={row.occurrence_id}
                    onPress={() => router.push({ pathname: '/commitment/[id]', params: { id: row.occurrence_id } })}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderTopWidth: i === 0 ? 0 : 0.5, borderTopColor: color.hairline }}
                  >
                    <ResultMark kind={kind} size={28} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <T weight="semibold" numberOfLines={1}>{row.title}</T>
                      <T size={12} tone={color.grey}>
                        {clock(new Date(row.starts_at))} · {kind === 'moved' ? `Moved${row.moved_to ? ` to ${shortDate(new Date(row.moved_to))}` : ''}` : kind === 'kept' ? 'Kept' : kind === 'waiting' ? 'Waiting for confirmation' : 'Missed'}
                      </T>
                    </View>
                    {right ? <T weight="semibold" size={14} tone={right.startsWith('−') ? color.ink : color.grey} style={{ fontVariant: ['tabular-nums'] }}>{right}</T> : null}
                  </Pressable>
                );
              })}
              </Card>
            </View>
          ))}
          {hidden ? (
            <Pressable
              onPress={() => setDays(days === 14 ? 28 : null)}
              style={({ pressed }) => ({ alignSelf: 'center', minHeight: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: color.fill, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
            >
              <T weight="semibold" size={14}>{days === 14 ? 'Show 14 more days' : 'Show all'}</T>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>

      <Sheet open={!!writing} onClose={() => setWriting(null)} title="This week’s words">
        <T size={13} tone={color.grey} style={{ paddingHorizontal: 4, lineHeight: 19 }}>
          You led {writing?.name} last week, so everyone in it sees this under the circle until Sunday.
        </T>
        <TextInput
          value={words}
          onChangeText={setWords}
          maxLength={80}
          autoFocus
          placeholder="Nobody skips leg day."
          placeholderTextColor={color.muted}
          style={{ height: 52, borderRadius: 14, backgroundColor: color.fill, paddingHorizontal: 16, ...font.semibold, fontSize: 17, color: color.ink }}
        />
        <T size={12} tone={color.muted} style={{ alignSelf: 'flex-end', paddingHorizontal: 4, fontVariant: ['tabular-nums'] }}>{words.length}/80</T>
        <ErrorText>{wordsError}</ErrorText>
        <Button label="Save" height={50} busy={busy} disabled={!words.trim() || words.trim() === (writing?.words ?? '')} onPress={() => saveWords(words)} />
        {writing?.words ? <Button label="Remove the words" kind="quiet" height={44} disabled={busy} onPress={() => saveWords('')} /> : null}
      </Sheet>
    </Screen>
  );
}

// One circle's week: everyone ranked by how much they kept of what they shared with it, then
// underneath, the words last week's leader picked for everyone.
function CircleWeekCard({ ci, me, onWrite }: { ci: CircleWeek; me: string; onWrite: () => void }) {
  const members = ci.members ?? [];
  const kept = members.reduce((n, m) => n + m.kept, 0);
  const settled = members.reduce((n, m) => n + m.kept + m.missed, 0);
  const leaderName = ci.leader ? (ci.leader.id === me ? 'You' : firstName(ci.leader.display_name)) : null;
  return (
    <Card style={{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <T weight="semibold" size={17} numberOfLines={1} style={{ flexShrink: 1 }}>{ci.name}</T>
        <T size={13} tone={color.grey} style={{ fontVariant: ['tabular-nums'] }}>{settled ? `${kept} of ${settled} kept` : 'Nothing settled yet'}</T>
      </View>

      {members.map((m, i) => {
        const done = m.kept + m.missed;
        return (
          <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <T size={13} weight="semibold" tone={color.muted} style={{ width: 14, fontVariant: ['tabular-nums'] }}>{i + 1}</T>
            <Avatar name={m.display_name} tone={m.tone} size={28} />
            <View style={{ flex: 1, gap: 5 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <T size={14} weight={m.id === me ? 'semibold' : 'medium'} numberOfLines={1} style={{ flexShrink: 1 }}>
                  {m.id === me ? 'You' : firstName(m.display_name)}
                </T>
                {/* A little way after the name, in the space before the count. */}
                <View style={{ flex: 1, alignItems: 'flex-start', paddingLeft: 14 }}>
                  {ci.leader?.id === m.id ? <T size={12} weight="medium" tone={color.ink} numberOfLines={1}>Last week’s leader</T> : null}
                </View>
                <T size={13} tone={color.grey} style={{ fontVariant: ['tabular-nums'] }}>{done ? `${m.kept} of ${done}` : '—'}</T>
              </View>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: color.track, overflow: 'hidden' }}>
                <View style={{ width: `${done ? (m.kept / done) * 100 : 0}%`, height: 4, borderRadius: 2, backgroundColor: color.solid }} />
              </View>
            </View>
          </View>
        );
      })}

      <View style={{ paddingTop: 12, borderTopWidth: 0.5, borderTopColor: color.hairline, gap: 6 }}>
        {ci.words ? (
          <>
            <T weight="semibold" size={17} style={{ lineHeight: 23 }}>“{ci.words}”</T>
            <T size={12} tone={color.grey}>{ci.can_write ? 'Your words for the week' : `${leaderName}, last week’s leader`}</T>
          </>
        ) : !ci.can_write ? (
          <T size={13} tone={color.grey} style={{ lineHeight: 19 }}>
            {leaderName
              ? `${leaderName} led last week and hasn’t picked this week’s words yet.`
              : 'Nobody led last week. Keep the most this week and you pick next week’s words.'}
          </T>
        ) : null}
        {ci.can_write ? (
          <Pressable
            onPress={onWrite}
            style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: color.fill, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
          >
            <T weight="semibold" size={13}>{ci.words ? 'Change the words' : 'You led last week · pick this week’s words'}</T>
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
}

// History in days, newest first (the rows already come newest first).
function byDay(rows: HistoryRow[]): { date: string; rows: HistoryRow[] }[] {
  const days: { date: string; rows: HistoryRow[] }[] = [];
  for (const row of rows) {
    const day = days.find((d) => d.date === row.local_date);
    if (day) day.rows.push(row);
    else days.push({ date: row.local_date, rows: [row] });
  }
  return days;
}

// The calendar date n days before today, "YYYY-MM-DD" (history rows carry local dates).
function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return isoDate(d);
}

// "Today" / "Yesterday" / "Wednesday 3 December".
function dayHeading(iso: string): string {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (iso === isoDate(today)) return 'Today';
  if (iso === isoDate(yesterday)) return 'Yesterday';
  return longDate(fromIso(iso));
}

// "2 of 3 kept", counting only what has settled. Empty when nothing has.
function tally(rows: HistoryRow[]): string {
  const kept = rows.filter((r) => r.status !== 'moved' && r.result === 'kept').length;
  const settled = rows.filter((r) => r.status !== 'moved' && (r.result === 'kept' || r.result === 'missed')).length;
  return settled ? `${kept} of ${settled} kept` : '';
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <T weight="medium" size={20} style={{ letterSpacing: -0.4, fontVariant: ['tabular-nums'] }}>{value}</T>
      <T size={12} tone={color.grey}>{label}</T>
    </View>
  );
}

// Places the marker within the tier band it falls in, so the bar reads by tier rather than raw percent.
function barPosition(pct: number): number {
  const bands: [number, number, number, number][] = [
    [0, 70, 0, 25],
    [70, 85, 25, 50],
    [85, 93, 50, 75],
    [93, 100, 75, 100],
  ];
  for (const [lo, hi, a, b] of bands) {
    if (pct < hi || hi === 100) return a + ((Math.min(pct, hi) - lo) / (hi - lo)) * (b - a);
  }
  return 100;
}
