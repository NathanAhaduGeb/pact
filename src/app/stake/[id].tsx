import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useStripe } from '@stripe/stripe-react-native';
import { Avatar, Button, Details, ErrorText, InfoPanel, Loading, Row, Screen, T } from '@/components/ui';
import { api, type StakeInvite } from '@/lib/api';
import { clockFromTime, duelRule, duelShort, duelSpec, firstName, fromIso, longDate, money, repeatLabel, stakeShort, upTo } from '@/lib/format';
import { addCard } from '@/lib/payments';
import { useSession } from '@/lib/session';
import { callFunction } from '@/lib/supabase';
import { color } from '@/lib/theme';
import { useLoad } from '@/lib/useLoad';

// A partner asked you into a pot or a duel.
export default function StakeInviteScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const stripe = useStripe();
  const { profile, refreshProfile } = useSession();
  const { data, loading, error: loadError, reload } = useLoad<StakeInvite | null>(async () => (await api.stakeInvites()).find((i) => i.commitment.id === id) ?? null, [id]);
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!data) {
    return (
      <Screen style={{ padding: 20 }}>
        {loading ? <Loading /> : loadError ? <ErrorText onRetry={reload}>{loadError}</ErrorText> : <T tone={color.grey}>This invite has already been answered.</T>}
      </Screen>
    );
  }
  const c = data.commitment;
  const owner = firstName(data.owner_name);
  const duel = c.stake_kind === 'duel';
  const firstDate = c.once_date ?? c.starts_on;
  const rule = duel
    ? duelRule(duelSpec(c), owner)
    : `${owner} does “${c.title}”, and you confirm whether it was done. You each put in ${upTo(c.stake_cents, c.repeat_days.length)}. Kept: you both get it back. Missed: you’re both charged ${money(c.stake_cents)}. Your card is held each time it runs, and nothing is charged unless ${owner} misses.`;

  const respond = async (accept: boolean) => {
    setError(null);
    setBusy(accept ? 'yes' : 'no');
    try {
      if (accept && !duel && !profile?.has_payment_method) {
        const added = await addCard(stripe);
        if (!added) return;
        await refreshProfile();
      }
      await callFunction('stakes', { action: 'respond', commitment_id: c.id, invite_version: c.invite_version, accept });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t go through.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingTop: 20, flexDirection: 'row', justifyContent: 'flex-start' }}>
        <Pressable onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center' }}>
          <T weight="medium" tone={color.grey}>Not now</T>
        </Pressable>
      </View>
      <View style={{ alignItems: 'center', paddingTop: 16, gap: 14 }}>
        <Avatar name={data.owner_name} tone={data.owner_tone} size={64} />
        <T weight="semibold" size={26} style={{ textAlign: 'center', letterSpacing: -0.5 }}>
          {owner} {duel ? 'challenged you to a duel' : 'wants you in a pot'}
        </T>
      </View>
      <Details style={{ marginTop: 24 }}>
        <Row first><T tone={color.grey}>Commitment</T><T weight="semibold">{c.title}</T></Row>
        {firstDate ? <Row><T tone={color.grey}>{c.once_date ? 'Date' : 'Starting'}</T><T weight="semibold">{longDate(fromIso(firstDate))}</T></Row> : null}
        <Row><T tone={color.grey}>When</T><T weight="semibold">{clockFromTime(c.start_time)} – {clockFromTime(c.end_time)}</T></Row>
        <Row><T tone={color.grey}>Repeats</T><T weight="semibold">{repeatLabel(c.repeat_days)}</T></Row>
        <Row><T tone={color.grey}>On it</T><T weight="semibold">{duel ? duelShort(c) : stakeShort(c.stake_kind, c.stake_cents)}</T></Row>
        {duel && c.duel_side && c.duel_terms ? <Row><T tone={color.grey}>{c.duel_side === 'winner' ? 'Winner gets' : 'Loser gets'}</T><T weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>{c.duel_terms}</T></Row> : null}
      </Details>
      <View style={{ marginTop: 12 }}><InfoPanel text={rule} footnote={duel ? undefined : 'Made a mistake? You can correct it within 24 hours and you’re both refunded.'} /></View>
      <View style={{ marginTop: 10 }}><ErrorText>{error}</ErrorText></View>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 10, paddingBottom: 8 }}>
        <Button label={duel ? 'Accept the duel' : profile?.has_payment_method ? 'Join the pot' : 'Add card and join'} busy={busy === 'yes'} onPress={() => respond(true)} />
        <Button label="Decline" kind="secondary" height={50} busy={busy === 'no'} onPress={() => respond(false)} />
      </View>
    </Screen>
  );
}
