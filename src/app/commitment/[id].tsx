import { useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { TimeField } from '@/components/form';
import { BackIcon } from '@/components/icons';
import { Sheet } from '@/components/Sheet';
import { Button, Card, ErrorText, InfoPanel, Loading, Row, Screen, T } from '@/components/ui';
import { api, type OccurrenceDetail } from '@/lib/api';
import { clock, countdown, firstName, joinNames, money, range, refundLine, shortDate, stakeShort } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { callFunction, supabase } from '@/lib/supabase';
import { color, font } from '@/lib/theme';
import { useLoad, useNow } from '@/lib/useLoad';

export default function CheckIn() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const me = useUserId();
  const now = useNow(15000);
  const { data, error, reload } = useLoad<OccurrenceDetail | null>(() => api.occurrence(id), [id]);
  const [sheet, setSheet] = useState<'move' | 'miss' | null>(null);
  const [note, setNote] = useState('');
  const [moveTo, setMoveTo] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setMinutes(0, 0, 0);
    return d;
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!data) {
    return (
      <Screen>
        <Header onBack={() => router.back()} />
        {error ? <View style={{ padding: 20 }}><ErrorText>{error}</ErrorText></View> : <Loading />}
      </Screen>
    );
  }

  const { occurrence: o, commitment: c } = data;
  const mine = data.participants.find((p) => p.user_id === me);
  const isOwner = c.owner === me;
  const start = Date.parse(o.starts_at);
  const end = Date.parse(o.ends_at);
  const live = o.status === 'open' && now >= start && now < end;
  const upcoming = o.status === 'open' && now < start;
  const canAct = !!mine && mine.result === 'open' && o.status === 'open';
  const isDuel = c.stake_kind === 'duel';
  const canMove = isOwner && !isDuel && canAct && now < end;
  const other = firstName(data.partner_name ?? '');
  const confirmerName = firstName(data.verifier_name ?? 'your partner');
  const participantIds = data.participants.map((p) => p.user_id);
  // Claims I'm the one to confirm, and misses I can still correct.
  const toConfirm = data.participants.filter((p) => p.result === 'claimed' && confirmerOf(c, p.user_id, participantIds) === me);
  const toRevise = data.participants.filter(
    (p) => p.result === 'missed' && p.user_id !== me && confirmerOf(c, p.user_id, participantIds) === me &&
      now - Date.parse(p.confirmed_at ?? p.checked_at ?? '') < 24 * 3600 * 1000,
  );
  const day = new Date(start).toDateString() === new Date().toDateString() ? 'today' : shortDate(new Date(start));

  const label = o.status === 'moved' ? 'Moved'
    : mine?.result === 'claimed' ? `Waiting for ${isDuel ? other || firstName(data.owner_name) : confirmerName} to confirm`
    : mine?.result === 'kept' ? 'Kept'
    : mine?.result === 'missed' && mine.disputed ? 'Missed · not confirmed'
    : mine?.result === 'missed' ? 'Missed'
    : live ? 'Happening now'
    : upcoming ? `Starts at ${clock(new Date(start))}`
    : 'Waiting to settle';

  const act = async (result: 'kept' | 'missed') => {
    setBusy(result);
    setActionError(null);
    try {
      const res = await callFunction<{ status: string }>('check-in', { occurrence_id: o.id, result, note: note.trim() || undefined });
      setSheet(null);
      if (res.status === 'kept') router.replace({ pathname: '/kept/[id]', params: { id: o.id } });
      else await reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'That didn’t go through.');
    } finally {
      setBusy(null);
    }
  };

  const move = async () => {
    setBusy('move');
    setActionError(null);
    const { error: err } = await supabase.rpc('move_occurrence', { p_occurrence: o.id, p_new_start: moveTo.toISOString(), p_note: note.trim() || null });
    setBusy(null);
    if (err) {
      setActionError(err.message);
      return;
    }
    setSheet(null);
    router.back();
  };

  const myStake = data.stakes.find((s) => s.payer === me);
  const refundable = !!myStake && myStake.status === 'captured' && myStake.transfer_status !== 'paid' && !!myStake.payable_after && Date.parse(myStake.payable_after) > now;

  const revise = (userId: string, name: string) => {
    Alert.alert(`Change ${name}’s result to kept?`, 'Do this only if you got it wrong. Any money charged for it is refunded.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Change to kept',
        onPress: async () => {
          try {
            await callFunction('confirm', { action: 'revise', occurrence_id: o.id, user_id: userId });
            await reload();
          } catch (e) {
            Alert.alert('Couldn’t change it', e instanceof Error ? e.message : 'Try again.');
          }
        },
      },
    ]);
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <Header onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 8, gap: 6 }}>
          <T weight="semibold" size={14} tone={live ? color.accent : color.grey}>{label}</T>
          <T weight="semibold" size={30} style={{ letterSpacing: -0.6, lineHeight: 35 }}>{c.title}</T>
          <T tone={color.grey}>{range(o.starts_at, o.ends_at)} {day}{!isOwner ? ` · ${firstName(data.owner_name)}’s commitment` : ''}</T>
        </View>

        {live ? (
          <Card style={{ marginHorizontal: 16, marginTop: 20, paddingVertical: 18, paddingHorizontal: 16, gap: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <T weight="medium" size={40} style={{ letterSpacing: -1, fontVariant: ['tabular-nums'] }}>{countdown(end - now)}</T>
              <T size={13} tone={color.grey}>left until {clock(new Date(end))}</T>
            </View>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: color.track, overflow: 'hidden' }}>
              <View style={{ width: `${Math.min(100, ((now - start) / (end - start)) * 100)}%`, height: 4, backgroundColor: color.ink }} />
            </View>
          </Card>
        ) : null}

        <Card style={{ marginHorizontal: 16, marginTop: 12 }}>
          <Row first>
            <T tone={color.grey}>Who sees it</T>
            <T weight="semibold">{joinNames(data.viewers.map(firstName))}</T>
          </Row>
          <Row>
            <T tone={color.grey}>On it</T>
            <T weight="semibold">{isDuel ? `Duel with ${isOwner ? other : firstName(data.owner_name)}` : stakeShort(c.stake_kind, c.stake_cents)}</T>
          </Row>
          {isDuel && c.punishment ? (
            <Row>
              <T tone={color.grey}>Loser</T>
              <T weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>{c.punishment}</T>
            </Row>
          ) : null}
          {c.stake_kind === 'solo' || c.stake_kind === 'pot' ? (
            <Row>
              <T tone={color.grey}>Confirmed by</T>
              <T weight="semibold">{confirmerName}</T>
            </Row>
          ) : null}
          {isOwner && !isDuel ? (
            <Row>
              <T tone={color.grey}>Moves left this week</T>
              <T weight="semibold" style={{ fontVariant: ['tabular-nums'] }}>{data.moves_left} of 4</T>
            </Row>
          ) : null}
          {isDuel ? data.participants.map((p) => (
            <Row key={p.user_id}>
              <T tone={color.grey}>{p.user_id === me ? 'You' : firstName(p.name)}</T>
              <T weight="semibold">{p.result === 'open' ? 'Not yet' : p.result === 'claimed' ? 'Waiting to confirm' : p.result === 'kept' ? 'Kept' : 'Missed'}</T>
            </Row>
          )) : null}
        </Card>

        {mine?.note ? (
          <Card style={{ marginHorizontal: 16, marginTop: 12, padding: 16, gap: 4 }}>
            <T size={12} tone={color.grey}>Your note</T>
            <T>{mine.note}</T>
          </Card>
        ) : null}

        {toConfirm.map((p) => (
          <View key={p.user_id} style={{ marginHorizontal: 16, marginTop: 12 }}>
            <Button
              label={`Confirm ${firstName(p.name)}’s check-in`}
              height={50}
              onPress={() => router.push({ pathname: '/confirm/[id]', params: { id: o.id, user: p.user_id } })}
            />
          </View>
        ))}

        {toRevise.map((p) => (
          <Pressable key={p.user_id} onPress={() => revise(p.user_id, firstName(p.name))} style={{ marginHorizontal: 20, marginTop: 12 }}>
            <T size={13} tone={color.grey}>Got {firstName(p.name)}’s result wrong? <T size={13} weight="semibold">Change it to kept</T></T>
          </Pressable>
        ))}

        {mine?.result === 'claimed' ? (
          <View style={{ marginHorizontal: 16, marginTop: 12 }}>
            <InfoPanel text={`${isDuel ? other || firstName(data.owner_name) : confirmerName} has been asked to confirm you did it. It counts as kept once they say yes. If nobody answers within 24 hours, it counts as kept.`} />
          </View>
        ) : myStake && myStake.status !== 'pending' ? (
          <View style={{ marginHorizontal: 16, marginTop: 12 }}>
            <InfoPanel text={stakeStatusLine(myStake.status, myStake.amount_cents, myStake.recipient_kind)} footnote={refundable ? refundLine(confirmerName) : undefined} />
          </View>
        ) : null}

        <View style={{ paddingHorizontal: 16, paddingTop: 12 }}><ErrorText>{actionError}</ErrorText></View>
      </ScrollView>

      {canAct ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 10 }}>
          {upcoming ? <T size={13} tone={color.grey} style={{ textAlign: 'center' }}>Check in once it starts.</T> : null}
          <Button label="I kept it" busy={busy === 'kept'} disabled={upcoming} onPress={() => act('kept')} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {isOwner && !isDuel ? (
              <Button
                label={data.moves_left > 0 ? 'Move it' : 'No moves left'}
                kind="secondary"
                height={50}
                disabled={!canMove || data.moves_left <= 0}
                onPress={() => { setNote(''); setSheet('move'); }}
                style={{ flex: 1 }}
              />
            ) : null}
            <Button label="I missed it" kind="secondary" height={50} onPress={() => { setNote(''); setSheet('miss'); }} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}

      <Sheet open={sheet === 'move'} onClose={() => setSheet(null)} title="Move it before it ends">
        <T tone={color.grey} style={{ lineHeight: 21, paddingHorizontal: 4 }}>
          Moving before {clock(new Date(end))} keeps your streak and your badge. {data.viewers.length ? `${joinNames(data.viewers.map(firstName))} ${data.viewers.length === 1 ? 'gets' : 'get'} told the new time. ` : ''}
          You can move up to 4 times a week, and you have {data.moves_left} left.
        </T>
        <View style={{ gap: 8 }}>
          <T weight="medium" size={13} tone={color.grey} style={{ paddingHorizontal: 4 }}>New start</T>
          <TimeField label="New start" mode="datetime" value={moveTo} onChange={setMoveTo} display={`${shortDate(moveTo)}, ${clock(moveTo)}`} />
        </View>
        <NoteBox value={note} onChange={setNote} placeholder="Lab ran late, doing it first thing tomorrow." who={data.viewers} />
        <ErrorText>{actionError}</ErrorText>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Cancel" kind="secondary" height={50} onPress={() => setSheet(null)} style={{ flex: 1 }} />
          <Button label="Move it" height={50} busy={busy === 'move'} onPress={move} style={{ flex: 1 }} />
        </View>
      </Sheet>

      <Sheet open={sheet === 'miss'} onClose={() => setSheet(null)} title="Own the miss">
        <T tone={color.grey} style={{ lineHeight: 21, paddingHorizontal: 4 }}>{missCopy(data, me)}</T>
        <NoteBox value={note} onChange={setNote} placeholder="What happened?" who={data.viewers} />
        <ErrorText>{actionError}</ErrorText>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Cancel" kind="secondary" height={50} onPress={() => setSheet(null)} style={{ flex: 1 }} />
          <Button label="Mark missed" height={50} busy={busy === 'missed'} onPress={() => act('missed')} style={{ flex: 1 }} />
        </View>
      </Sheet>
    </Screen>
  );
}

function Header({ onBack }: { onBack: () => void }) {
  return (
    <View style={{ paddingHorizontal: 8, paddingTop: 4 }}>
      <Pressable accessibilityLabel="Back" onPress={onBack} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <BackIcon />
      </Pressable>
    </View>
  );
}

function NoteBox({ value, onChange, placeholder, who }: { value: string; onChange: (s: string) => void; placeholder: string; who: string[] }) {
  return (
    <View style={{ gap: 8 }}>
      <T weight="medium" size={13} tone={color.grey} style={{ paddingHorizontal: 4 }}>
        {who.length ? `A note for ${joinNames(who.map(firstName))}` : 'A note for yourself'}
      </T>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={color.muted}
        multiline
        maxLength={280}
        style={{ minHeight: 84, borderRadius: 14, backgroundColor: color.fill, paddingHorizontal: 14, paddingTop: 12, fontFamily: font.regular, fontSize: 15, color: color.ink, textAlignVertical: 'top' }}
      />
    </View>
  );
}

function missCopy(d: OccurrenceDetail, me: string): string {
  const c = d.commitment;
  const other = firstName(d.partner_name ?? 'your partner');
  const who = d.viewers.length ? `${joinNames(d.viewers.map(firstName))} will see your note.` : '';
  switch (c.stake_kind) {
    case 'solo':
      return `This counts against your badge, and your ${money(c.stake_cents)} goes to the cause. ${who}`;
    case 'pot':
      return `This counts against your badge, and your ${money(c.stake_cents)} and ${other}’s ${money(c.stake_cents)} are lost to the cause. ${who}`;
    case 'duel': {
      const them = c.owner === me ? other : firstName(d.owner_name);
      return `This counts against your badge. If ${them} keeps it, you lose the duel and ${c.punishment ?? 'do the punishment'}. ${who}`;
    }
    default:
      return `This counts against your badge. ${who}`;
  }
}

function stakeStatusLine(status: string, cents: number, recipient: string | null): string {
  const m = money(cents);
  switch (status) {
    case 'held':
      return `${m} is held on your card. Nothing is charged unless you miss.`;
    case 'released':
      return `Kept. The ${m} hold was released, so nothing was charged.`;
    case 'captured':
      return recipient === 'winner'
        ? `${m} was charged and goes to the winner after the 24-hour window.`
        : `${m} was charged and goes to the cause after the 24-hour window.`;
    case 'refunded':
      return `${m} was refunded to your card.`;
    case 'failed':
      return `We couldn’t hold ${m} on your card, so there was no money on this one. Check your card in Account.`;
    case 'expired':
      return `The ${m} hold expired before this settled, so nothing was charged.`;
    default:
      return `${m} on it.`;
  }
}

// Who has to confirm a person's "I kept it" (mirrors confirmerFor in the edge functions).
function confirmerOf(c: OccurrenceDetail['commitment'], userId: string, participantIds: string[]): string | null {
  if (c.stake_kind === 'solo') return c.verifier;
  if (c.stake_kind === 'pot') return c.stake_status === 'accepted' ? c.stake_partner : null;
  if (c.stake_kind === 'duel' && c.stake_partner && participantIds.length >= 2) return userId === c.owner ? c.stake_partner : c.owner;
  return null;
}
