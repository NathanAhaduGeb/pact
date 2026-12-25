import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Counter } from '@/components/Counter';
import { Avatar, Button, Card, Details, ErrorText, Loading, Row, Screen, SplitValue, T } from '@/components/ui';
import { api, type ConfirmRequest } from '@/lib/api';
import { amount, clock, duelShort, firstName, money, range } from '@/lib/format';
import { callFunction } from '@/lib/supabase';
import { color } from '@/lib/theme';
import { useLoad } from '@/lib/useLoad';

// "Did Sam keep it?" — the confirmer's side of a check-in (matches the "Confirm a partner's check-in" design).
export default function ConfirmCheckIn() {
  const { id = '', user = '' } = useLocalSearchParams<{ id?: string; user?: string }>();
  const router = useRouter();
  const { data, loading, error: loadError, reload } = useLoad<ConfirmRequest | null>(
    async () => (await api.confirmations()).find((r) => r.occurrence_id === id && (!user || r.user_id === user)) ?? null,
    [id, user],
  );
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<ConfirmRequest | null>(null);
  // Counter duels: the confirmer can fix the number before saying yes.
  const [fixing, setFixing] = useState(false);
  const [fixed, setFixed] = useState<number | null>(null);

  const req = data ?? snapshot;
  if (!req) {
    return (
      <Screen style={{ padding: 20 }}>
        {loading ? <Loading /> : loadError ? <ErrorText onRetry={reload}>{loadError}</ErrorText> : <T tone={color.grey}>This check-in has already been answered.</T>}
      </Screen>
    );
  }
  const name = firstName(req.name);
  const onIt = req.stake_kind === 'pot' ? `${money(req.stake_cents * 2)} pot`
    : req.stake_kind === 'solo' ? `${money(req.stake_cents)} · ${name}’s money`
    : req.stake_kind === 'duel' ? duelShort(req) : 'Just their word';
  const counting = req.duel_mode === 'count';
  const theirs = req.count ?? 0;
  const final = fixed ?? theirs;

  const respond = async (yes: boolean) => {
    setBusy(yes ? 'yes' : 'no');
    setError(null);
    try {
      setSnapshot(req);
      await callFunction('confirm', {
        action: 'answer',
        occurrence_id: req.occurrence_id,
        user_id: req.user_id,
        yes,
        ...(counting && yes && final !== theirs ? { count: final } : {}),
      });
      setAnswer(yes ? 'yes' : 'no');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t go through.');
    } finally {
      setBusy(null);
    }
  };

  const heading = answer === 'yes' ? 'Confirmed'
    : answer === 'no' ? 'Marked missed'
    : counting ? `Did ${name} get ${amount(theirs, req.duel_unit)}?`
    : `Did ${name} keep it?`;
  const sub = answer === 'yes'
    ? counting ? `${name}’s ${amount(final, req.duel_unit)} counts.` : `${name}’s check-in counts.${req.stake_kind === 'pot' ? ' You won’t be charged for this run.' : ''}`
    : answer === 'no'
      ? `${name} has been told. If you got this wrong, you can change it within 24 hours${req.stake_kind === 'duel' ? '' : ' and the money is refunded'}.`
      : counting ? `${name} locked in ${amount(theirs, req.duel_unit)}. If that’s off, fix the number before you confirm.`
      : `${name} says this is done. It only counts once you confirm.`;

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingTop: 20, flexDirection: 'row' }}>
        <Pressable onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center' }}>
          <T weight="medium" tone={color.grey}>Not now</T>
        </Pressable>
      </View>

      <View style={{ paddingTop: 12, alignItems: 'center', gap: 14 }}>
        <Avatar name={req.name} tone={req.tone} size={64} />
        <T weight="semibold" size={26} style={{ textAlign: 'center', letterSpacing: -0.5, lineHeight: 31 }}>{heading}</T>
        <T tone={color.grey} style={{ textAlign: 'center', lineHeight: 22 }}>{sub}</T>
      </View>

      <Details style={{ marginTop: 24 }}>
        <Row first><T tone={color.grey}>Commitment</T><T weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>{req.title}</T></Row>
        <Row><T tone={color.grey}>When</T><T weight="semibold">{range(req.starts_at, req.ends_at)}</T></Row>
        <Row><T tone={color.grey}>Checked in</T><T weight="semibold">{clock(new Date(req.checked_at))}</T></Row>
        <Row><T tone={color.grey}>On it</T><SplitValue main={onIt} aside={req.stake_kind === 'pot' ? `(${money(req.stake_cents)} each)` : null} /></Row>
        {req.stake_kind === 'duel' && req.duel_side && req.duel_terms ? (
          <Row>
            <T tone={color.grey}>{req.duel_side === 'winner' ? 'Winner gets' : 'Loser gets'}</T>
            <T weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>{req.duel_terms}</T>
          </Row>
        ) : null}
      </Details>

      {counting && fixing && !answer ? (
        <Card style={{ marginTop: 12, paddingVertical: 20 }}>
          <Counter value={final} unit={req.duel_unit} onChange={setFixed} />
        </Card>
      ) : null}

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
          <Button
            label={counting ? `Yes, ${amount(final, req.duel_unit)}` : `Yes, ${name} kept it`}
            busy={busy === 'yes'}
            disabled={busy === 'no'}
            onPress={() => respond(true)}
          />
          {counting && !fixing ? (
            <Button label="Fix the number" kind="secondary" height={50} onPress={() => setFixing(true)} />
          ) : null}
          <Button label={counting ? `${name} didn’t do it` : `No, ${name} didn’t`} kind={counting ? 'quiet' : 'secondary'} height={50} busy={busy === 'no'} disabled={busy === 'yes'} onPress={() => respond(false)} />
        </View>
      )}
    </Screen>
  );
}
