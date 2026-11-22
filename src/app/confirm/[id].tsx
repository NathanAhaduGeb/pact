import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Avatar, Button, Card, ErrorText, Loading, Row, Screen, T } from '@/components/ui';
import { api, type ConfirmRequest } from '@/lib/api';
import { clock, firstName, money, range } from '@/lib/format';
import { callFunction } from '@/lib/supabase';
import { color } from '@/lib/theme';
import { useLoad } from '@/lib/useLoad';

// "Did Sam keep it?" — the confirmer's side of a check-in (matches the "Confirm a partner's check-in" design).
export default function ConfirmCheckIn() {
  const { id = '', user = '' } = useLocalSearchParams<{ id?: string; user?: string }>();
  const router = useRouter();
  const { data, loading } = useLoad<ConfirmRequest | null>(
    async () => (await api.confirmations()).find((r) => r.occurrence_id === id && (!user || r.user_id === user)) ?? null,
    [id, user],
  );
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<ConfirmRequest | null>(null);

  const req = data ?? snapshot;
  if (!req) {
    return (
      <Screen style={{ padding: 20 }}>
        {loading ? <Loading /> : <T tone={color.grey}>This check-in has already been answered.</T>}
      </Screen>
    );
  }
  const name = firstName(req.name);
  const onIt = req.stake_kind === 'pot' ? `${money(req.stake_cents * 2)} pot (${money(req.stake_cents)} each)`
    : req.stake_kind === 'solo' ? `${money(req.stake_cents)} · ${name}’s money`
    : req.stake_kind === 'duel' ? 'Duel' : 'Just their word';

  const respond = async (yes: boolean) => {
    setBusy(yes ? 'yes' : 'no');
    setError(null);
    try {
      setSnapshot(req);
      await callFunction('confirm', { action: 'answer', occurrence_id: req.occurrence_id, user_id: req.user_id, yes });
      setAnswer(yes ? 'yes' : 'no');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t go through.');
    } finally {
      setBusy(null);
    }
  };

  const heading = answer === 'yes' ? 'Confirmed' : answer === 'no' ? 'Marked missed' : `Did ${name} keep it?`;
  const sub = answer === 'yes'
    ? `${name}’s check-in counts.${req.stake_kind === 'pot' ? ` Your ${money(req.stake_cents)} hold is released.` : ''}`
    : answer === 'no'
      ? `${name} has been told. If you got this wrong, you can change it within 24 hours${req.stake_kind === 'duel' ? '' : ' and the money is refunded'}.`
      : `${name} says this is done. It only counts once you confirm.`;

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingTop: 8, flexDirection: 'row' }}>
        <Pressable onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center' }}>
          <T weight="medium" tone={color.grey}>Not now</T>
        </Pressable>
      </View>

      <View style={{ paddingTop: 20, alignItems: 'center', gap: 14 }}>
        <Avatar name={req.name} tone={req.tone} size={64} />
        <T weight="semibold" size={26} style={{ textAlign: 'center', letterSpacing: -0.5, lineHeight: 31 }}>{heading}</T>
        <T tone={color.grey} style={{ textAlign: 'center', lineHeight: 22 }}>{sub}</T>
      </View>

      <Card style={{ marginTop: 24 }}>
        <Row first><T tone={color.grey}>Commitment</T><T weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>{req.title}</T></Row>
        <Row><T tone={color.grey}>When</T><T weight="semibold">{range(req.starts_at, req.ends_at)}</T></Row>
        <Row><T tone={color.grey}>Checked in</T><T weight="semibold">{clock(new Date(req.checked_at))}</T></Row>
        <Row><T tone={color.grey}>On it</T><T weight="semibold">{onIt}</T></Row>
        {req.stake_kind === 'duel' && req.punishment ? (
          <Row><T tone={color.grey}>Loser</T><T weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>{req.punishment}</T></Row>
        ) : null}
      </Card>

      {req.note ? (
        <Card style={{ marginTop: 12, paddingVertical: 14, paddingHorizontal: 16, gap: 4 }}>
          <T size={12} tone={color.grey}>{name}’s note</T>
          <T style={{ lineHeight: 21 }}>{req.note}</T>
        </Card>
      ) : null}

      <View style={{ marginTop: 10 }}><ErrorText>{error}</ErrorText></View>
      <View style={{ flex: 1 }} />

      {answer ? (
        <Button label="Done" onPress={() => router.back()} style={{ marginBottom: 8 }} />
      ) : (
        <View style={{ gap: 10, paddingBottom: 8 }}>
          <Button label={`Yes, ${name} kept it`} busy={busy === 'yes'} disabled={busy === 'no'} onPress={() => respond(true)} />
          <Button label={`No, ${name} didn’t`} kind="secondary" height={50} busy={busy === 'no'} disabled={busy === 'yes'} onPress={() => respond(false)} />
        </View>
      )}
    </Screen>
  );
}
