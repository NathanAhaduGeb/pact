import { useEffect } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Confetti } from '@/components/Confetti';
import { ArrowIcon, CheckIcon } from '@/components/icons';
import { Button, Card, Loading, Row, Screen, T, TierWord } from '@/components/ui';
import { api, type OccurrenceDetail } from '@/lib/api';
import { clock, firstName, joinNames, money } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { color, shadow } from '@/lib/theme';
import type { Stats } from '@/lib/types';
import { useLoad } from '@/lib/useLoad';

export default function Kept() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const me = useUserId();
  const { data } = useLoad<{ detail: OccurrenceDetail | null; stats: Stats }>(async () => {
    const [detail, stats] = await Promise.all([api.occurrence(id), api.stats()]);
    return { detail, stats };
  }, [id]);

  useEffect(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  }, []);

  if (!data?.detail) return <Screen><Loading /></Screen>;
  const { detail, stats } = data;
  const mine = detail.participants.find((p) => p.user_id === me);
  const c = detail.commitment;
  const myStake = detail.stakes.find((s) => s.payer === me);
  const others = detail.participants.filter((p) => p.user_id !== me);

  let moneyLine: [string, string] | null = null;
  if (c.stake_kind !== 'none' && myStake) {
    moneyLine = ['Hold released', `${money(c.stake_kind === 'solo' ? c.stake_cents : c.stake_cents * 2)} · nothing charged`];
  }
  if (c.stake_kind === 'duel' && others[0]) {
    const them = firstName(others[0].name);
    moneyLine = others[0].result === 'missed' ? ['Duel won', `${them} owes you`]
      : others[0].result === 'kept' ? ['Duel', 'You both kept it']
      : ['Duel', `Waiting on ${them}`];
  }

  const pct = stats.kept_pct ?? 0;
  const target = stats.next_threshold;
  const toGo = target ? keptNeeded(stats.kept, stats.missed, target) : 0;

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingTop: 96, alignItems: 'center', gap: 16 }}>
        <View style={{ width: 72, height: 72 }}>
          <Confetti />
          <View style={[{ width: 72, height: 72, borderRadius: 36, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center' }, shadow.button]}>
            <CheckIcon size={34} width={3} tint={color.paper} />
          </View>
        </View>
        <T weight="semibold" size={34} style={{ letterSpacing: -0.8 }}>Kept</T>
        <T tone={color.grey}>{c.title} · finished {clock(new Date(mine?.checked_at ?? Date.now()))}</T>
      </View>

      <Card style={{ marginTop: 32 }}>
        {moneyLine ? (
          <Row first>
            <T tone={color.grey}>{moneyLine[0]}</T>
            <T weight="semibold">{moneyLine[1]}</T>
          </Row>
        ) : null}
        <Row first={!moneyLine}>
          <T tone={color.grey}>{detail.viewers.length ? `${joinNames(detail.viewers.map(firstName))} ${detail.viewers.length === 1 ? 'was' : 'were'} told` : 'Recorded'}</T>
          <T weight="semibold">Just now</T>
        </Row>
        <Row>
          <T tone={color.grey}>Streak</T>
          <T weight="semibold">{stats.streak} {stats.streak === 1 ? 'day' : 'days'}</T>
        </Row>
      </Card>

      {stats.next_tier && target ? (
        <Card style={{ marginTop: 12, padding: 16, gap: 10 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <TierWord tier={stats.tier} size={15} />
              <ArrowIcon />
              <TierWord tier={stats.next_tier} size={15} />
            </View>
            <T size={13} tone={color.grey} style={{ fontVariant: ['tabular-nums'] }}>{pct}% of {target}%</T>
          </View>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: color.track }}>
            <View style={{ width: `${Math.min(100, pct)}%`, height: 4, borderRadius: 2, backgroundColor: color.ink }} />
            <View style={{ position: 'absolute', left: `${target}%`, top: -4, width: 2, height: 12, borderRadius: 1, backgroundColor: color.soft }} />
          </View>
          <T size={13} tone={color.grey}>
            {toGo > 0 ? `Keep your next ${toGo} and you reach ${stats.next_tier}.` : `You’re on track for ${stats.next_tier}.`}
          </T>
        </Card>
      ) : (
        <Card style={{ marginTop: 12, padding: 16, flexDirection: 'row', justifyContent: 'space-between' }}>
          <T tone={color.grey}>Badge</T>
          <TierWord tier={stats.tier} size={15} />
        </Card>
      )}

      <View style={{ flex: 1 }} />
      <Button label="Done" onPress={() => router.replace('/')} style={{ marginBottom: 8 }} />
    </Screen>
  );
}

// How many more kept in a row it takes to reach a percentage.
function keptNeeded(kept: number, missed: number, target: number): number {
  let k = kept;
  let n = 0;
  while (k + missed > 0 && (100 * k) / (k + missed) < target && n < 99) {
    k += 1;
    n += 1;
  }
  return n;
}
