import { useEffect } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Confetti } from '@/components/Confetti';
import { Rock } from '@/components/rock';
import { Button, Card, Details, ErrorText, Loading, Row, Screen, T, TierWord } from '@/components/ui';
import { api, type OccurrenceDetail } from '@/lib/api';
import { amount, audience, clock, firstName, joinNames, money } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { color } from '@/lib/theme';
import type { Stats } from '@/lib/types';
import { useLoad } from '@/lib/useLoad';

export default function Kept() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const me = useUserId();
  const { data, error, reload } = useLoad<{ detail: OccurrenceDetail | null; stats: Stats }>(async () => {
    const [detail, stats] = await Promise.all([api.occurrence(id), api.stats()]);
    return { detail, stats };
  }, [id]);

  useEffect(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  }, []);

  if (!data?.detail) {
    return (
      <Screen edges={['top', 'bottom']} style={{ padding: 16 }}>
        {error ? <ErrorText onRetry={reload}>{error}</ErrorText> : <Loading />}
        {error ? <Button label="Done" onPress={() => router.replace('/')} style={{ marginTop: 'auto' }} /> : null}
      </Screen>
    );
  }
  const { detail, stats } = data;
  const mine = detail.participants.find((p) => p.user_id === me);
  const c = detail.commitment;
  const myStake = detail.stakes.find((s) => s.payer === me);
  const others = detail.participants.filter((p) => p.user_id !== me);
  const told = audience(detail.viewers, detail.circles);

  let moneyLine: [string, string] | null = null;
  if (myStake?.status === 'released') {
    moneyLine = ['Hold released', `${money(myStake.amount_cents)} · nothing charged`];
  } else if (myStake?.status === 'held') {
    moneyLine = ['Release pending', money(myStake.amount_cents)];
  }
  if (c.stake_kind === 'duel' && others[0]) {
    const them = firstName(others[0].name);
    const prize = c.duel_side === 'winner' && c.duel_terms ? ` · you get: ${c.duel_terms}`
      : c.duel_side === 'loser' && c.duel_terms ? ` · ${them} gets: ${c.duel_terms}` : '';
    if (c.duel_mode === 'count') {
      const mineN = mine?.count ?? 0;
      const theirsN = others[0].count ?? 0;
      moneyLine = others[0].result === 'missed' ? ['Duel won', `${them} was out${prize}`]
        : others[0].result === 'kept' && mine?.result === 'kept'
          ? mineN > theirsN ? ['Duel won', `${mineN} to ${theirsN}${prize}`]
            : mineN === theirsN ? ['Duel', `A tie: ${amount(mineN, c.duel_unit)} each`]
            : ['Duel', `${them} won, ${theirsN} to ${mineN}`]
          : ['Duel', `Waiting on ${them}`];
    } else {
      moneyLine = others[0].result === 'missed' ? ['Duel won', `${them} didn’t do it${prize}`]
        : others[0].result === 'kept' ? ['Duel', 'You both did it. A draw']
        : ['Duel', `Waiting on ${them}`];
    }
  }

  const pct = stats.kept_pct ?? 0;
  const target = stats.next_threshold;
  const toGo = target ? keptNeeded(stats.kept, stats.missed, target) : 0;

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingTop: 96, alignItems: 'center', gap: 16 }}>
        <View style={{ width: 104, height: 72, alignItems: 'center', justifyContent: 'center' }}>
          <Confetti />
          <Rock width={104} />
        </View>
        <T weight="semibold" size={34} style={{ letterSpacing: -0.8 }}>Kept</T>
        <T tone={color.grey}>{c.title}{mine?.checked_at ? ` · finished ${clock(new Date(mine.checked_at))}` : ''}</T>
      </View>

      <Details style={{ marginTop: 32 }}>
        {moneyLine ? (
          <Row first>
            <T tone={color.grey}>{moneyLine[0]}</T>
            <T weight="semibold">{moneyLine[1]}</T>
          </Row>
        ) : null}
        <Row first={!moneyLine}>
          <T tone={color.grey}>{told.length ? `${joinNames(told)} ${told.length === 1 ? 'was' : 'were'} told` : 'Recorded'}</T>
          <T weight="semibold">Just now</T>
        </Row>
        <Row>
          <T tone={color.grey}>Streak</T>
          <T weight="semibold">{stats.streak} {stats.streak === 1 ? 'day' : 'days'}</T>
        </Row>
      </Details>

      {stats.next_tier && target ? (
        <Card style={{ marginTop: 12, padding: 16, gap: 10 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <T weight="semibold">
              {stats.tier}
              <T tone={color.soft}>{'  to  '}</T>
              {stats.next_tier}
            </T>
            <T size={13} tone={color.grey} style={{ fontVariant: ['tabular-nums'] }}>{pct}% of {target}%</T>
          </View>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: color.track }}>
            <View style={{ width: `${Math.min(100, pct)}%`, height: 4, borderRadius: 2, backgroundColor: color.solid }} />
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
