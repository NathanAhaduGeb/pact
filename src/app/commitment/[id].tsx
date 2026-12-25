import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { TimeField } from '@/components/form';
import { Counter } from '@/components/Counter';
import { BackIcon } from '@/components/icons';
import { Sheet } from '@/components/Sheet';
import { Button, Card, Details, ErrorText, InfoPanel, Loading, Row, Screen, SplitValue, T } from '@/components/ui';
import { PactStone } from '@/components/PactStone';
import { rockTone } from '@/components/rock';
import { api, type OccurrenceDetail } from '@/lib/api';
import { amount, audience, clock, countdown, duelShort, duelTerms, firstName, joinNames, money, range, refundLine, repeatLabel, shortDate, stakeShort } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { callFunction, friendlyError, supabase } from '@/lib/supabase';
import { color, font } from '@/lib/theme';
import { useLoad, useNow } from '@/lib/useLoad';

export default function CheckIn() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const me = useUserId();
  const now = useNow(15000);
  const { data, error, loading, reload } = useLoad<OccurrenceDetail | null>(() => api.occurrence(id), [id]);
  const [sheet, setSheet] = useState<'move' | 'miss' | null>(null);
  const [note, setNote] = useState('');
  const [moveTo, setMoveTo] = useState(() => new Date());
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Counter duels: my running count is kept here and saved shortly after each tap,
  // and the screen refreshes every few seconds so both people see each other's number.
  const [myCount, setMyCount] = useState<number | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsaved = useRef<number | null>(null);
  const counting = data?.commitment.duel_mode === 'count';
  const countOpen = !!data && counting && data.occurrence.status === 'open' &&
    now >= Date.parse(data.occurrence.starts_at) && now < Date.parse(data.occurrence.ends_at) + 3600 * 1000;
  const savedCount = data?.participants.find((p) => p.user_id === me)?.count ?? 0;
  const count = myCount ?? savedCount;
  useEffect(() => {
    if (!countOpen) return;
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [countOpen, reload]);
  // Leaving right after a tap still saves it.
  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (unsaved.current !== null) supabase.rpc('set_duel_count', { p_occurrence: id, p_count: unsaved.current }).then(() => undefined);
    unsaved.current = null;
  }, [id]);
  const changeCount = (n: number) => {
    setMyCount(n);
    unsaved.current = n;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      unsaved.current = null;
      supabase.rpc('set_duel_count', { p_occurrence: id, p_count: n }).then(({ error: err }) => {
        if (err) setActionError(friendlyError(err));
      });
    }, 400);
  };

  if (!data) {
    return (
      <Screen>
        <Header onBack={() => router.back()} />
        {error ? <View style={{ padding: 16 }}><ErrorText onRetry={reload}>{error}</ErrorText></View>
          : loading ? <Loading />
          : <T tone={color.grey} style={{ padding: 20 }}>This one isn’t there any more.</T>}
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
  const closed = now >= end + 3600_000;
  const canAct = !!mine && mine.result === 'open' && o.status === 'open' && !closed;
  const isDuel = c.stake_kind === 'duel';
  const who = audience(data.viewers, data.circles);
  // From now until the server's limit, in the picker's steps of 5 minutes.
  const step = 5 * 60_000;
  const moveFrom = Math.floor(now / step + 1) * step;
  const moveUntil = Math.floor((data.move_until ? Date.parse(data.move_until) : now + 72 * 3600_000) / step) * step;
  const inReach = (t: number) => new Date(Math.min(Math.max(t, moveFrom), moveUntil));
  const canMove = isOwner && !isDuel && canAct && now < end && moveFrom <= moveUntil;
  const other = firstName(data.partner_name ?? '');
  // In a duel the other side is the partner for the owner, and the owner for the partner.
  const opponent = isOwner ? other : firstName(data.owner_name);
  const confirmerName = firstName(data.verifier_name ?? 'your friend');
  const participantIds = data.participants.map((p) => p.user_id);
  // Claims I'm the one to confirm, and misses I can still correct.
  const toConfirm = data.participants.filter((p) => p.result === 'claimed' && confirmerOf(c, p.user_id, participantIds) === me);
  const toRevise = data.participants.filter(
    (p) => p.result === 'missed' && p.user_id !== me && confirmerOf(c, p.user_id, participantIds) === me &&
      now - Date.parse(p.confirmed_at ?? p.checked_at ?? '') < 24 * 3600 * 1000,
  );
  const day = new Date(start).toDateString() === new Date().toDateString() ? 'today' : shortDate(new Date(start));

  const label = o.status === 'moved' ? 'Moved'
    : mine?.result === 'claimed' ? `Waiting for ${isDuel ? opponent : confirmerName} to confirm`
    : mine?.result === 'kept' ? 'Kept'
    : mine?.result === 'missed' && mine.disputed ? 'Missed · not confirmed'
    : mine?.result === 'missed' ? 'Missed'
    : live || upcoming ? null
    : closed ? 'Check-in closed' : 'Waiting to settle';

  const act = async (result: 'kept' | 'missed') => {
    setBusy(result);
    setActionError(null);
    try {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      unsaved.current = null; // the check-in carries the count
      const res = await callFunction<{ status: string }>('check-in', {
        occurrence_id: o.id,
        result,
        note: note.trim() || undefined,
        ...(counting && result === 'kept' ? { count } : {}),
      });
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
      setActionError(friendlyError(err));
      return;
    }
    setSheet(null);
    router.back();
  };

  // A sheet starts clean, and its error doesn't linger on the screen once it's closed.
  const openSheet = (s: 'move' | 'miss') => {
    setNote('');
    setActionError(null);
    if (s === 'move') {
      // The same time tomorrow (or the first day after that's still ahead).
      const next = new Date(start);
      do next.setDate(next.getDate() + 1); while (next.getTime() <= now);
      setMoveTo(inReach(next.getTime()));
    }
    setSheet(s);
  };
  const closeSheet = () => {
    setSheet(null);
    setActionError(null);
  };

  const myStake = data.stakes.find((s) => s.payer === me);
  const refundable = !!myStake && myStake.status === 'captured' && !!myStake.refundable_until && Date.parse(myStake.refundable_until) > now;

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

  const leave = () => {
    const what = isDuel ? 'duel' : 'pot';
    Alert.alert(`Leave this ${what}?`, `If it’s on now or starts within 4 hours, that one still counts. After that you’re out, and ${firstName(data.owner_name)} carries on with nothing on it.`, [
      { text: 'Stay in', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          try {
            await callFunction('stakes', { action: 'leave', commitment_id: c.id });
            router.back();
          } catch (e) {
            Alert.alert('Couldn’t leave', e instanceof Error ? e.message : 'Try again.');
          }
        },
      },
    ]);
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <Header
        onBack={() => router.back()}
        onEdit={isOwner && c.active ? () => router.push({ pathname: '/commitment/new', params: { edit: c.id } }) : undefined}
        onReply={!isOwner ? () => router.push({ pathname: '/chat/[id]', params: { id: c.owner, task: o.id } }) : undefined}
      />
      {/* Only as tall as its content, so the rock gets the space left over. */}
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 8, gap: 6 }}>
          {label ? <T weight="semibold" size={14} tone={color.grey}>{label}</T> : null}
          <T weight="semibold" size={30} style={{ letterSpacing: -0.6, lineHeight: 35 }}>{c.title}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <T tone={color.grey}>{range(o.starts_at, o.ends_at)}</T>
            <T tone={color.grey}>{` ${day}${!isOwner ? ` · ${firstName(data.owner_name)}’s commitment` : ''}`}</T>
          </View>
        </View>

        {live ? (
          <Card style={{ marginHorizontal: 16, marginTop: 20, paddingVertical: 18, paddingHorizontal: 16, gap: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <T weight="medium" size={40} style={{ letterSpacing: -1, fontVariant: ['tabular-nums'] }}>{countdown(end - now)}</T>
              <T size={13} tone={color.grey}>left until {clock(new Date(end))}</T>
            </View>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: color.track, overflow: 'hidden' }}>
              <View style={{ width: `${Math.min(100, ((now - start) / (end - start)) * 100)}%`, height: 4, backgroundColor: color.solid }} />
            </View>
          </Card>
        ) : null}

        {/* Values in the rock's own colour, to go with the rock below. */}
        <Details style={{ marginHorizontal: 16, marginTop: 24 }} valueTone={rockTone.front}>
          <Row first>
            <T tone={color.grey}>Repeats</T>
            <T weight="semibold">{repeatLabel(c.repeat_days)}</T>
          </Row>
          <Row>
            <T tone={color.grey}>Who sees it</T>
            <T weight="semibold" numberOfLines={1} style={{ flexShrink: 1, textAlign: 'right' }}>{joinNames(audience(data.viewers, data.circles))}</T>
          </Row>
          <Row>
            <T tone={color.grey}>On it</T>
            {c.stake_kind === 'pot' ? (
              <SplitValue main={`${money(c.stake_cents * 2)} pot`} aside={`(${money(c.stake_cents)} each)`} />
            ) : (
              <T weight="semibold">{isDuel ? `${duelShort(c)} · with ${opponent}` : stakeShort(c.stake_kind, c.stake_cents)}</T>
            )}
          </Row>
          {isDuel && duelTerms(c.duel_side, c.duel_terms) ? (
            <Row>
              <T tone={color.grey}>{c.duel_side === 'winner' ? 'Winner gets' : 'Loser gets'}</T>
              <T weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>{c.duel_terms}</T>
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
              <T weight="semibold" tone={data.moves_left > 0 ? rockTone.front : color.muted} style={{ fontVariant: ['tabular-nums'] }}>{data.moves_left} of 4</T>
            </Row>
          ) : null}
          {/* Each side's standing, once the duel has started. */}
          {isDuel && !upcoming ? data.participants.map((p) => (
            <Row key={p.user_id}>
              <T tone={color.grey}>{p.user_id === me ? 'You' : firstName(p.name)}</T>
              <T weight="semibold" style={{ fontVariant: ['tabular-nums'] }}>{duelStatus(p, counting ? c.duel_unit : null, p.user_id === me && countOpen ? count : null)}</T>
            </Row>
          )) : null}
        </Details>

        {counting && countOpen && canAct ? (
          <Card style={{ marginHorizontal: 16, marginTop: 12, paddingVertical: 24, paddingHorizontal: 16, gap: 18 }}>
            <Counter value={count} unit={c.duel_unit} onChange={changeCount} />
            {data.participants.filter((p) => p.user_id !== me).map((p) => {
              const theirs = p.count ?? 0;
              const total = Math.max(1, count + theirs);
              const them = firstName(p.name);
              const lead = count > theirs ? `You’re ahead by ${count - theirs}` : count < theirs ? `${them}’s ahead by ${theirs - count}` : 'All square';
              return (
                <View key={p.user_id} style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <T size={13} weight="semibold" style={{ fontVariant: ['tabular-nums'] }}>You · {count}</T>
                    <T size={13} weight="semibold" tone={color.grey} style={{ fontVariant: ['tabular-nums'] }}>
                      {theirs} · {them}{p.result === 'claimed' || p.result === 'kept' ? ' (locked in)' : ''}
                    </T>
                  </View>
                  <View style={{ flexDirection: 'row', height: 8, gap: 3 }}>
                    <View style={{ flex: Math.max(count / total, 0.04), borderRadius: 4, backgroundColor: color.solid }} />
                    <View style={{ flex: Math.max(theirs / total, 0.04), borderRadius: 4, backgroundColor: color.outline }} />
                  </View>
                  <T size={13} tone={color.grey} style={{ textAlign: 'center', marginTop: 4 }}>{lead}</T>
                </View>
              );
            })}
          </Card>
        ) : null}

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
            <InfoPanel text={`${isDuel ? opponent : confirmerName} has been asked to confirm you did it. It counts as kept once they say yes. If nobody answers within 24 hours, it counts as kept.`} />
          </View>
        ) : myStake && myStake.status !== 'pending' ? (
          <View style={{ marginHorizontal: 16, marginTop: 12 }}>
            <InfoPanel text={stakeStatusLine(myStake.status, myStake.amount_cents, o.status === 'resolved')} footnote={refundable ? refundLine(confirmerName) : undefined} />
          </View>
        ) : null}

        {c.active && c.stake_partner === me && c.stake_status === 'accepted' ? (
          <Pressable accessibilityRole="button" onPress={leave} style={{ alignSelf: 'center', minHeight: 44, marginTop: 8, paddingHorizontal: 12, justifyContent: 'center' }}>
            <T size={13} weight="semibold" tone={color.grey}>Leave this {isDuel ? 'duel' : 'pot'}</T>
          </Pressable>
        ) : null}
      </ScrollView>

      {/* The empty space between the details and the buttons: a rock to turn over while you wait. */}
      <PactStone />

      {canAct ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 10 }}>
          {/* Above the buttons that caused it; a sheet shows its own while open. */}
          {!sheet ? <ErrorText>{actionError}</ErrorText> : null}
          {upcoming ? <T size={13} tone={color.grey} style={{ textAlign: 'center' }}>Check in once it starts.</T> : null}
          <Button
            label={counting ? `Lock in ${amount(count, c.duel_unit)}` : 'I kept it'}
            busy={busy === 'kept'}
            disabled={upcoming}
            onPress={() => act('kept')}
          />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {isOwner && !isDuel ? (
              <Button
                label={data.moves_left > 0 ? 'Move it' : 'No moves left'}
                kind="secondary"
                height={50}
                disabled={!canMove || data.moves_left <= 0}
                onPress={() => openSheet('move')}
                style={{ flex: 1 }}
              />
            ) : null}
            <Button label={counting ? 'I’m out' : 'I missed it'} kind="secondary" height={50} onPress={() => openSheet('miss')} style={{ flex: 1 }} />
          </View>
          {isOwner && !isDuel && data.moves_left <= 0 ? (
            <T size={12.5} tone={color.grey} style={{ textAlign: 'center', lineHeight: 18 }}>
              You’ve used all 4 moves this week. They reset Monday.
            </T>
          ) : isOwner && !isDuel && moveFrom > moveUntil ? (
            <T size={12.5} tone={color.grey} style={{ textAlign: 'center', lineHeight: 18 }}>
              It can’t be moved again: the hold on your card runs out soon.
            </T>
          ) : null}
        </View>
      ) : null}

      <Sheet open={sheet === 'move'} onClose={closeSheet} title="Move it before it ends">
        <T tone={color.grey} style={{ lineHeight: 21, paddingHorizontal: 4 }}>
          Moving before {clock(new Date(end))} keeps your streak and your badge. {who.length ? `${joinNames(who)} ${who.length === 1 ? 'gets' : 'get'} told the new time. ` : ''}
          It can start any time until {clock(new Date(moveUntil))} on {shortDate(new Date(moveUntil))}. You can move up to 4 times a week, and you have {data.moves_left} left.
        </T>
        <View style={{ gap: 8 }}>
          <T weight="medium" size={13} tone={color.grey} style={{ paddingHorizontal: 4 }}>New start</T>
          <TimeField label="New start" mode="datetime" value={moveTo} onChange={(d) => setMoveTo(inReach(d.getTime()))} minimumDate={new Date(moveFrom)} maximumDate={new Date(moveUntil)} display={`${shortDate(moveTo)}, ${clock(moveTo)}`} />
        </View>
        <NoteBox value={note} onChange={setNote} placeholder="Lab ran late, doing it first thing tomorrow." who={who} />
        <ErrorText>{actionError}</ErrorText>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Cancel" kind="secondary" height={50} onPress={closeSheet} style={{ flex: 1 }} />
          <Button label="Move it" height={50} busy={busy === 'move'} onPress={move} style={{ flex: 1 }} />
        </View>
      </Sheet>

      <Sheet open={sheet === 'miss' && canAct} onClose={closeSheet} title="Own the miss">
        <T tone={color.grey} style={{ lineHeight: 21, paddingHorizontal: 4 }}>{missCopy(data, me)}</T>
        <NoteBox value={note} onChange={setNote} placeholder="What happened?" who={who} />
        <ErrorText>{actionError}</ErrorText>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Cancel" kind="secondary" height={50} onPress={closeSheet} style={{ flex: 1 }} />
          <Button label="Mark missed" height={50} busy={busy === 'missed'} onPress={() => act('missed')} style={{ flex: 1 }} />
        </View>
      </Sheet>
    </Screen>
  );
}

function Header({ onBack, onEdit, onReply }: { onBack: () => void; onEdit?: () => void; onReply?: () => void }) {
  return (
    <View style={{ paddingHorizontal: 8, paddingTop: 4, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <Pressable accessibilityLabel="Back" onPress={onBack} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <BackIcon />
      </Pressable>
      {onEdit ? (
        <Pressable accessibilityRole="button" onPress={onEdit} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
          <T weight="medium" tone={color.grey}>Edit</T>
        </Pressable>
      ) : onReply ? (
        <Pressable accessibilityRole="button" onPress={onReply} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
          <T weight="medium" tone={color.grey}>Reply</T>
        </Pressable>
      ) : null}
    </View>
  );
}

function NoteBox({ value, onChange, placeholder, who }: { value: string; onChange: (s: string) => void; placeholder: string; who: string[] }) {
  return (
    <View style={{ gap: 8 }}>
      <T weight="medium" size={13} tone={color.grey} style={{ paddingHorizontal: 4 }}>
        {who.length ? `A note for ${joinNames(who)}` : 'A note for yourself'}
      </T>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={color.muted}
        multiline
        maxLength={280}
        style={{ minHeight: 84, borderRadius: 14, backgroundColor: color.fill, paddingHorizontal: 14, paddingTop: 12, ...font.regular, fontSize: 15, color: color.ink, textAlignVertical: 'top' }}
      />
    </View>
  );
}

function missCopy(d: OccurrenceDetail, me: string): string {
  const c = d.commitment;
  const other = firstName(d.partner_name ?? 'your friend');
  const names = audience(d.viewers, d.circles);
  const who = names.length ? `${joinNames(names)} will see your note.` : '';
  switch (c.stake_kind) {
    case 'solo':
      return `This counts against your badge, and you’re charged ${money(c.stake_cents)}. ${who}`;
    case 'pot':
      return `This counts against your badge, and you and ${other} are each charged ${money(c.stake_cents)}. ${who}`;
    case 'duel': {
      const them = c.owner === me ? other : firstName(d.owner_name);
      const terms = c.duel_side === 'loser' && c.duel_terms ? c.duel_terms : null;
      return c.duel_mode === 'count'
        ? `This counts against your badge, and ${them} wins unless they’re out too.${terms ? ` The loser gets: ${terms}.` : ''} ${who}`
        : `This counts against your badge. If ${them} does it, you lose the duel${terms ? ` and get: ${terms}` : ''}. ${who}`;
    }
    default:
      return `This counts against your badge. ${who}`;
  }
}

// One person's line in a duel: "Not yet", "7 eggs · confirmed", "Missed".
function duelStatus(p: OccurrenceDetail['participants'][number], unit: string | null, live: number | null): string {
  if (unit !== null) {
    const n = amount(live ?? p.count ?? 0, unit);
    if (p.result === 'open') return (live ?? p.count) ? `${n} so far` : 'Not yet';
    if (p.result === 'claimed') return `${n} · to confirm`;
    if (p.result === 'kept') return `${n} · confirmed`;
    return p.disputed ? 'Not confirmed' : 'Out';
  }
  return p.result === 'open' ? 'Not yet' : p.result === 'claimed' ? 'Waiting to confirm' : p.result === 'kept' ? 'Kept' : 'Missed';
}

// settled: the result is in, so a hold that's still there is on its way out.
function stakeStatusLine(status: string, cents: number, settled: boolean): string {
  const m = money(cents);
  switch (status) {
    case 'held':
      return settled ? `The result is in. The ${m} hold on your card is being settled.` : `${m} is held on your card. Nothing is charged unless you miss.`;
    case 'released':
      return `Kept. The ${m} hold was released, so nothing was charged.`;
    case 'captured':
      return `${m} was charged for the miss.`;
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
