import { Pressable, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { ResultMark } from '@/components/marks';
import { Card, ErrorText, Label, Loading, Screen, T } from '@/components/ui';
import { api, type HistoryRow } from '@/lib/api';
import { money, shortDate } from '@/lib/format';
import { color, tierColor, type Tier } from '@/lib/theme';
import type { Stats } from '@/lib/types';
import { useLoad } from '@/lib/useLoad';

const TIERS: Tier[] = ['Flaky', 'Steady', 'Solid', 'Ironclad'];

export default function Ledger() {
  const router = useRouter();
  const { data, error } = useLoad<{ stats: Stats; history: HistoryRow[] }>(async () => {
    const [stats, history] = await Promise.all([api.stats(), api.history()]);
    return { stats, history };
  }, []);

  if (!data) {
    return (
      <Screen>
        {error ? <View style={{ padding: 20 }}><ErrorText>{error}</ErrorText></View> : <Loading />}
      </Screen>
    );
  }
  const { stats, history } = data;
  const pct = stats.kept_pct;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
        <View style={{ paddingTop: 14, paddingLeft: 20, paddingRight: 16, gap: 2 }}>
          <T size={13} tone={color.grey}>Last 30 days</T>
          <T weight="semibold" size={34} style={{ letterSpacing: -0.8, lineHeight: 38 }}>Ledger</T>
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

        <View style={{ marginHorizontal: 16, marginTop: 22, gap: 10 }}>
          <Label>History</Label>
          {history.length === 0 ? (
            <Card style={{ padding: 18 }}><T tone={color.grey}>Your kept, moved and missed commitments show up here.</T></Card>
          ) : (
            <Card style={{ overflow: 'hidden' }}>
              {history.map((row, i) => {
                const kind = row.status === 'moved' ? 'moved' : row.result === 'kept' ? 'kept' : row.result === 'claimed' ? 'open' : 'missed';
                const s = row.stake;
                let right = '';
                if (row.won_cents > 0) right = money(row.won_cents, { sign: true });
                else if (s?.status === 'captured') right = money(-s.amount_cents, { sign: true });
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
                        {shortDate(new Date(row.starts_at))} · {kind === 'moved' ? `Moved${row.moved_to ? ` to ${shortDate(new Date(row.moved_to))}` : ''}` : kind === 'kept' ? 'Kept' : kind === 'open' ? 'Waiting for confirmation' : 'Missed'}
                      </T>
                    </View>
                    {right ? <T weight="semibold" size={14} tone={right.startsWith('−') ? color.ink : color.grey} style={{ fontVariant: ['tabular-nums'] }}>{right}</T> : null}
                  </Pressable>
                );
              })}
            </Card>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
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
