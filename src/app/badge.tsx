import { useEffect } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { Confetti } from '@/components/Confetti';
import { Button, Details, ErrorText, Loading, Row, Screen, T, TierWord } from '@/components/ui';
import { api } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { color, tierColor, type Tier } from '@/lib/theme';
import type { Stats } from '@/lib/types';
import { useLoad } from '@/lib/useLoad';

const TIERS: Tier[] = ['Flaky', 'Steady', 'Solid', 'Ironclad'];
const THRESHOLD: Record<Tier, number> = { Flaky: 0, Steady: 70, Solid: 85, Ironclad: 93 };

// The moment a badge changes. Shown once: opening it marks the new badge as seen.
export default function Badge() {
  const router = useRouter();
  const { data: stats, error, reload } = useLoad<Stats>(() => api.stats(), []);

  useEffect(() => {
    if (stats) supabase.rpc('mark_tier_seen').then(() => undefined);
  }, [stats]);

  if (!stats) {
    return (
      <Screen edges={['top', 'bottom']} style={{ padding: 16 }}>
        {error ? <ErrorText onRetry={reload}>{error}</ErrorText> : <Loading />}
        {error ? <Button label="Got it" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ marginTop: 'auto' }} /> : null}
      </Screen>
    );
  }
  const from = stats.tier_seen ?? stats.tier;
  const to = stats.tier;
  const changed = from !== to;
  const up = TIERS.indexOf(to) > TIERS.indexOf(from);
  const pct = stats.kept_pct ?? 0;
  const back = TIERS[TIERS.indexOf(to) + 1];

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingTop: 110, alignItems: 'center', gap: 10 }}>
        <T weight="medium" size={13} tone={color.grey}>{!changed ? 'Your badge' : up ? 'You moved up' : 'You dropped'}</T>
        <View style={{ alignItems: 'center', justifyContent: 'center' }}>
          {changed && up ? <View style={{ position: 'absolute', width: 72, height: 72 }}><Confetti /></View> : null}
          <T weight="semibold" size={56} tone={tierColor[to]} style={{ letterSpacing: -1.8, lineHeight: 64 }}>{to}</T>
        </View>
        <T tone={color.grey} style={{ textAlign: 'center', lineHeight: 21, paddingHorizontal: 24 }}>
          {!changed
            ? `You’ve kept ${pct}% over the last 30 days.`
            : up
            ? `You’ve kept ${pct}% over the last 30 days. Your friends can see it.`
            : `You’ve kept ${pct}% over the last 30 days. ${back && back === from ? `Get back to ${THRESHOLD[from]}% to be ${from} again.` : 'Your friends can see it.'}`}
        </T>
      </View>

      {changed ? (
        <Details style={{ marginTop: 36 }}>
          <Row first>
            <T tone={color.grey}>Before</T>
            <TierWord tier={from} size={15} />
          </Row>
          <Row>
            <T tone={color.grey}>Now</T>
            <TierWord tier={to} size={15} />
          </Row>
        </Details>
      ) : null}

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 22 }}>
        {TIERS.map((t) => (
          <T key={t} size={13} weight={t === to ? 'semibold' : 'regular'} tone={tierColor[t]} style={{ opacity: t === to ? 1 : 0.55 }}>{t}</T>
        ))}
      </View>

      <View style={{ flex: 1 }} />
      <Button label={changed && up ? 'Nice' : 'Got it'} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ marginBottom: 8 }} />
    </Screen>
  );
}
