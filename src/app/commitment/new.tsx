import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useStripe } from '@stripe/stripe-react-native';
import { DayPicker, Field, StakePicker, TimeField } from '@/components/form';
import { Button, Chip, ErrorText, InfoPanel, Label, Loading, Screen, T } from '@/components/ui';
import { api, type CircleSummary, type PartnerSummary } from '@/lib/api';
import { DUEL_MODES, DUEL_UNITS, type DuelMode, type DuelSide, firstName, fromIso, isoDate, longDate, LOSER_GETS, money, refundLine, repeatLabel, stakeRule, WINNER_GETS } from '@/lib/format';
import { addCard } from '@/lib/payments';
import { askForPushOnce } from '@/lib/push';
import { useSession } from '@/lib/session';
import { callFunction, friendlyError, supabase } from '@/lib/supabase';
import { color, font, shadow } from '@/lib/theme';
import type { Commitment, StakeKind } from '@/lib/types';
import { must, useLoad, useNow } from '@/lib/useLoad';

const AMOUNTS = [500, 1000, 2000, 5000];

function at(hour: number, minute = 0): Date {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d;
}

function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// "21:00:00" -> today at 9pm.
function fromTime(t: string): Date {
  const [h, m] = t.split(':').map(Number);
  return at(h, m);
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function dayWord(d: Date): string {
  const today = startOfToday();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (isoDate(d) === isoDate(today)) return `Today, ${longDate(d)}`;
  if (isoDate(d) === isoDate(tomorrow)) return `Tomorrow, ${longDate(d)}`;
  return longDate(d);
}

// Inside this many hours of its next start, a change needs the partner's OK or a move (edit-commitment).
const LOCK_HOURS = 4;

interface Existing {
  commitment: Commitment;
  viewers: string[];
  circles: string[];
  nextStart: string | null; // the next run that hasn't started
  runsToday: boolean;
  movesLeft: number;
}

async function loadExisting(id: string): Promise<Existing> {
  const [commitment, viewers, circles, next, today, movesLeft] = await Promise.all([
    must<Commitment>(supabase.from('commitments').select('*').eq('id', id).single()),
    must<{ viewer: string }[]>(supabase.from('commitment_viewers').select('viewer').eq('commitment_id', id)),
    must<{ circle_id: string }[]>(supabase.from('commitment_circles').select('circle_id').eq('commitment_id', id)),
    must<{ starts_at: string }[]>(
      supabase.from('occurrences').select('starts_at').eq('commitment_id', id).eq('status', 'open')
        .gt('starts_at', new Date().toISOString()).order('starts_at').limit(1),
    ),
    must<{ id: string }[]>(supabase.from('occurrences').select('id').eq('commitment_id', id).eq('source', 'schedule').eq('local_date', isoDate(new Date())).limit(1)),
    must<number>(supabase.rpc('moves_left')),
  ]);
  return {
    commitment,
    viewers: viewers.map((v) => v.viewer),
    circles: circles.map((c) => c.circle_id),
    nextStart: next[0]?.starts_at ?? null,
    runsToday: today.length > 0,
    movesLeft,
  };
}

// New, or editing an existing one (?edit=<commitment id>).
export default function CommitmentScreen() {
  const router = useRouter();
  const { circle, edit } = useLocalSearchParams<{ circle?: string; edit?: string }>();
  const { data, error, reload } = useLoad<{ partners: PartnerSummary[]; circles: CircleSummary[]; existing: Existing | null }>(async () => {
    const [partners, circles, existing] = await Promise.all([api.partners(), api.circles(), edit ? loadExisting(edit) : null]);
    return { partners, circles, existing };
  }, [edit]);

  // An edit waits for the commitment so the form starts from it; a new one can start straight away.
  if (edit && !data) {
    return (
      <Screen edges={['top', 'bottom']} style={{ padding: 16 }}>
        <Pressable onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center', marginTop: 4 }}>
          <T weight="medium" tone={color.grey}>Cancel</T>
        </Pressable>
        {error ? <ErrorText onRetry={reload}>{error}</ErrorText> : <Loading />}
      </Screen>
    );
  }
  return (
    <CommitmentForm
      partners={data?.partners}
      circles={data?.circles ?? []}
      existing={data?.existing ?? null}
      loadError={data ? null : error}
      reload={reload}
      circle={circle}
    />
  );
}

function CommitmentForm({ partners, circles, existing, loadError, reload: reloadPeople, circle }: {
  partners: PartnerSummary[] | undefined;
  circles: CircleSummary[];
  existing: Existing | null;
  loadError: string | null;
  reload: () => void;
  circle?: string;
}) {
  const router = useRouter();
  const stripe = useStripe();
  const { profile, refreshProfile } = useSession();
  const now = useNow(30000);
  const people = partners;
  const c = existing?.commitment;
  const isDuel = c?.stake_kind === 'duel';

  const [title, setTitle] = useState(c?.title ?? '');
  const [start, setStart] = useState(() => (c ? fromTime(c.start_time) : at(21)));
  const [end, setEnd] = useState(() => (c ? fromTime(c.end_time) : at(22)));
  const [days, setDays] = useState(() => (c ? [1, 2, 3, 4, 5, 6, 7].map((d) => c.repeat_days.includes(d)) : [true, true, true, true, true, true, true]));
  // New commitments default to the next available start date.
  const [datePick, setDatePick] = useState<Date | null>(() => {
    const iso = c ? c.once_date ?? c.starts_on : null;
    return iso ? fromIso(iso) : null;
  });
  const [viewers, setViewers] = useState<string[]>(existing?.viewers ?? []);
  const [shareCircles, setShareCircles] = useState<string[]>(existing?.circles ?? (circle ? [circle] : []));
  const [stake, setStake] = useState<StakeKind>(c?.stake_kind ?? 'none');
  const [cents, setCents] = useState(c?.stake_cents || 1000);
  // "Other": an amount typed in dollars, $1 to $100 (what the database allows).
  const [amountCustom, setAmountCustom] = useState(() => !!c && c.stake_cents > 0 && !AMOUNTS.includes(c.stake_cents));
  const [customAmount, setCustomAmount] = useState(() => (c && c.stake_cents > 0 && !AMOUNTS.includes(c.stake_cents) ? String(c.stake_cents / 100) : ''));
  const [stakePartner, setStakePartner] = useState<string | null>(c?.stake_partner ?? null);
  const [verifierPick, setVerifierPick] = useState<string | null>(c?.verifier ?? null);
  const [duelMode, setDuelMode] = useState<DuelMode>(c?.duel_mode ?? 'count');
  const [unitPick, setUnitPick] = useState<string>(() => (!c?.duel_unit ? 'eggs' : DUEL_UNITS.includes(c.duel_unit) ? c.duel_unit : 'custom'));
  const [customUnit, setCustomUnit] = useState(c?.duel_unit && !DUEL_UNITS.includes(c.duel_unit) ? c.duel_unit : '');
  const [side, setSide] = useState<DuelSide | null>(isDuel ? c.duel_side : 'winner');
  const [termsPick, setTermsPick] = useState<string>(() => {
    if (!isDuel || !c.duel_side || !c.duel_terms) return 'Coffee';
    return (c.duel_side === 'winner' ? WINNER_GETS : LOSER_GETS).includes(c.duel_terms) ? c.duel_terms : 'custom';
  });
  const [customTerms, setCustomTerms] = useState(
    isDuel && c.duel_side && c.duel_terms && !(c.duel_side === 'winner' ? WINNER_GETS : LOSER_GETS).includes(c.duel_terms) ? c.duel_terms : '',
  );
  const [busy, setBusy] = useState<'save' | 'move' | 'end' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const list = partners ?? [];
  const repeat = days.map((on, i) => (on ? i + 1 : 0)).filter(Boolean);
  const needsPartner = stake === 'pot' || stake === 'duel';
  const needsMoney = stake === 'solo' || stake === 'pot';
  const partnerId = needsPartner ? stakePartner ?? viewers[0] ?? list[0]?.id ?? null : null;
  // My money still needs someone else to confirm it was done.
  const verifierId = stake === 'solo' ? verifierPick ?? viewers[0] ?? list[0]?.id ?? null : null;
  const confirmerId = stake === 'solo' ? verifierId : partnerId;
  const confirmerName = firstName(list.find((p) => p.id === confirmerId)?.display_name ?? 'your friend');
  const unit = (unitPick === 'custom' ? customUnit : unitPick).trim().toLowerCase();
  const terms = side ? (termsPick === 'custom' ? customTerms : termsPick).trim() : '';
  const duel = useMemo(() => ({ mode: duelMode, unit, side, terms }), [duelMode, unit, side, terms]);
  const typedCents = Math.round(parseFloat(customAmount) * 100);
  const amountCents = amountCustom ? (Number.isFinite(typedCents) ? typedCents : 0) : cents;
  const rule = useMemo(() => stakeRule(stake, amountCents, repeat.length, confirmerName, duel), [stake, amountCents, repeat.length, confirmerName, duel]);
  const pickSide = (s: DuelSide | null) => {
    setSide(s);
    setTermsPick(s === 'loser' ? LOSER_GETS[0] : WINNER_GETS[0]);
    setCustomTerms('');
  };

  // A new schedule never starts with a run that has already passed.
  const date = datePick ?? (() => {
    const d = startOfToday();
    if (!c && hhmm(start) <= hhmm(new Date())) d.setDate(d.getDate() + 1);
    return d;
  })();
  const was = c ? c.once_date ?? c.starts_on : null;
  const minDate = was && fromIso(was) < startOfToday() ? fromIso(was) : startOfToday();
  const todayIso = isoDate(startOfToday());

  // Editing: close to the start, a change needs the confirmer's OK or a move.
  const movesLeft = existing?.movesLeft ?? 0;
  const locked = !!existing?.nextStart && Date.parse(existing.nextStart) - now < LOCK_HOURS * 3600 * 1000;
  const approverId = !c ? null
    : c.stake_kind === 'solo' ? c.verifier
    : (c.stake_kind === 'pot' || c.stake_kind === 'duel') && c.stake_status === 'accepted' ? c.stake_partner
    : null;
  const approverName = firstName(list.find((p) => p.id === approverId)?.display_name ?? 'your friend');
  // A one-off that's on today keeps its time (it can be moved instead); a repeating one's new time starts tomorrow.
  const timeLocked = !!c && repeat.length === 0 && c.once_date === todayIso && isoDate(date) === todayIso;
  const timeChanged = !!c && (hhmm(start) !== c.start_time.slice(0, 5) || hhmm(end) !== c.end_time.slice(0, 5));

  const toggleViewer = (id: string) =>
    setViewers((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  const toggleCircle = (id: string) =>
    setShareCircles((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));

  const commit = async (useMove = false) => {
    setError(null);
    if (title.trim().length === 0) {
      setError('Say what you’re committing to.');
      return;
    }
    if (hhmm(start) === hhmm(end)) {
      setError('Pick an end time that’s different from the start.');
      return;
    }
    if ((needsPartner && !partnerId) || (stake === 'solo' && !verifierId)) {
      setError('This needs a friend to confirm it. Invite someone first.');
      return;
    }
    if (stake === 'duel' && duelMode === 'count' && !unit) {
      setError('Say what you’re counting.');
      return;
    }
    if (stake === 'duel' && side && !terms) {
      setError(`Say what the ${side} gets.`);
      return;
    }
    if (needsMoney && (amountCents < 100 || amountCents > 10000)) {
      setError('Pick an amount between $1 and $100.');
      return;
    }
    if ((!c || repeat.length === 0) && isoDate(date) === todayIso && hhmm(start) <= hhmm(new Date()) && !timeLocked) {
      setError('That time has already passed today. Pick a later time or another day.');
      return;
    }
    setBusy(useMove ? 'move' : 'save');
    try {
      if (needsMoney && !profile?.has_payment_method) {
        const added = await addCard(stripe);
        if (!added) {
          setBusy(null);
          return;
        }
        await refreshProfile();
      }
      const fields = {
        title: title.trim(),
        start: hhmm(start),
        end: hhmm(end),
        repeat,
        once: repeat.length === 0 ? isoDate(date) : null,
        starts_on: repeat.length > 0 ? isoDate(date) : null,
        viewers,
        circles: shareCircles,
        stake_kind: stake,
        stake_cents: needsMoney ? amountCents : 0,
        stake_partner: partnerId,
        verifier: verifierId,
        duel_mode: stake === 'duel' ? duelMode : null,
        duel_unit: stake === 'duel' && duelMode === 'count' ? unit : null,
        duel_side: stake === 'duel' ? side : null,
        duel_terms: stake === 'duel' && side ? terms : null,
      };
      if (c) {
        const res = await callFunction<{ status: 'saved' | 'requested' }>('edit-commitment', {
          action: 'save',
          commitment_id: c.id,
          changes: fields,
          use_move: useMove,
        });
        router.back();
        if (res.status === 'requested') Alert.alert('Sent for approval', `${approverName} has been asked to OK the change. It applies once they do.`);
        return;
      }
      const { error: err } = await supabase.rpc('create_commitment', {
        p_title: fields.title,
        p_start: fields.start,
        p_end: fields.end,
        p_repeat: repeat,
        p_once: fields.once,
        p_starts_on: fields.starts_on,
        p_viewers: viewers,
        p_stake_kind: stake,
        p_stake_cents: fields.stake_cents,
        p_stake_partner: partnerId,
        p_verifier: verifierId,
        p_circles: shareCircles,
        p_duel_mode: fields.duel_mode,
        p_duel_unit: fields.duel_unit,
        p_duel_side: fields.duel_side,
        p_duel_terms: fields.duel_terms,
      });
      if (err) throw new Error(friendlyError(err));
      if (needsMoney) await callFunction('stakes', { action: 'place' }).catch(() => undefined);
      router.back();
      askForPushOnce();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save that. Try again.');
      setBusy(null);
    }
  };

  const endIt = () => {
    if (!c) return;
    Alert.alert(`End “${c.title}”?`, `It won’t come up again. If it’s on now or starts within ${LOCK_HOURS} hours, that one still counts.`, [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'End it',
        style: 'destructive',
        onPress: async () => {
          setError(null);
          setBusy('end');
          try {
            await callFunction('edit-commitment', { action: 'end', commitment_id: c.id });
            router.dismissTo('/');
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Couldn’t end that. Try again.');
            setBusy(null);
          }
        },
      },
    ]);
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ paddingTop: 20, paddingHorizontal: 16, paddingBottom: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Pressable onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center', width: 64 }}>
          <T weight="medium" tone={color.grey}>Cancel</T>
        </Pressable>
        <T weight="semibold" size={17}>{c ? 'Edit commitment' : 'New commitment'}</T>
        <View style={{ width: 64 }} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 24, gap: 18 }} keyboardShouldPersistTaps="handled">
        {c && locked ? (
          <InfoPanel text={`It starts within ${LOCK_HOURS} hours, so a change needs ${approverId ? `${approverName}’s OK, or ` : ''}one of your moves (${movesLeft} left this week).`} />
        ) : null}
        <Field label="Commitment">
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Read 30 pages"
            placeholderTextColor={color.muted}
            maxLength={80}
            returnKeyType="done"
            style={{ height: 52, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 16, ...font.semibold, fontSize: 17, color: color.ink, ...shadow.card }}
          />
        </Field>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Field label="Starts"><TimeField label="Starts" value={start} onChange={setStart} disabled={timeLocked} /></Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Ends"><TimeField label="Ends" value={end} onChange={setEnd} disabled={timeLocked} /></Field>
          </View>
        </View>
        {timeLocked ? (
          <T size={12.5} tone={color.grey} style={{ marginTop: -8, paddingHorizontal: 4 }}>It’s on today, so the time stays. Move it from its page instead.</T>
        ) : existing?.runsToday && timeChanged && repeat.length > 0 ? (
          <T size={12.5} tone={color.grey} style={{ marginTop: -8, paddingHorizontal: 4 }}>Today’s keeps its time. The new time starts tomorrow.</T>
        ) : null}

        <Field label="Repeats" right={<T weight="semibold" size={13}>{repeatLabel(repeat)}</T>}>
          <DayPicker days={days} onChange={setDays} />
        </Field>

        <Field label={repeat.length > 0 ? 'Starting' : 'Date'}>
          <TimeField
            label={repeat.length > 0 ? 'Starting' : 'Date'}
            mode="date"
            value={date}
            onChange={setDatePick}
            display={dayWord(date)}
            minimumDate={minDate}
          />
        </Field>

        <Field label="Who sees it">
          {loadError && !people ? (
            <ErrorText onRetry={reloadPeople}>{loadError}</ErrorText>
          ) : list.length === 0 && circles.length === 0 ? (
            <Pressable onPress={() => router.push('/invite')}>
              <T weight="semibold">Invite someone</T>
            </Pressable>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {circles.map((ci) => (
                <Chip key={ci.id} label={ci.name} on={shareCircles.includes(ci.id)} onPress={() => toggleCircle(ci.id)} />
              ))}
              {list.map((p) => (
                <Chip key={p.id} label={firstName(p.display_name)} on={viewers.includes(p.id)} onPress={() => toggleViewer(p.id)} />
              ))}
            </View>
          )}
        </Field>

        <Field label="What’s on it">
          <StakePicker value={stake} onChange={setStake} />
        </Field>

        {needsMoney ? (
          <View style={{ gap: 10 }}>
            <Label>{stake === 'solo' ? 'Amount' : 'Each puts in'}</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {AMOUNTS.map((a) => (
                <Chip key={a} label={money(a)} on={!amountCustom && cents === a} onPress={() => { setCents(a); setAmountCustom(false); }} />
              ))}
              <Chip label="Other" on={amountCustom} onPress={() => setAmountCustom(true)} />
            </View>
            {amountCustom ? (
              <View style={{ height: 48, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 4, ...shadow.card }}>
                <T weight="semibold" size={17} tone={color.grey}>$</T>
                <TextInput
                  value={customAmount}
                  onChangeText={(t) => setCustomAmount(t.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1').replace(/(\.\d{2})\d+/, '$1'))}
                  placeholder="15"
                  placeholderTextColor={color.muted}
                  keyboardType="decimal-pad"
                  autoFocus={!customAmount}
                  maxLength={6}
                  accessibilityLabel="Amount in dollars"
                  style={{ flex: 1, height: 48, ...font.semibold, fontSize: 17, color: color.ink }}
                />
                <T size={13} tone={color.muted}>$1 to $100</T>
              </View>
            ) : null}
          </View>
        ) : null}

        {stake === 'duel' ? (
          <View style={{ gap: 18 }}>
            <View style={{ gap: 10 }}>
              <Label>How you win</Label>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {DUEL_MODES.map((m) => {
                  const on = duelMode === m.id;
                  return (
                    <Pressable
                      key={m.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      onPress={() => setDuelMode(m.id)}
                      style={{ flex: 1, padding: 14, borderRadius: 18, gap: 3, backgroundColor: color.card, borderWidth: on ? 1.5 : 0, borderColor: color.solid, ...(on ? {} : shadow.card) }}
                    >
                      <T weight="semibold">{m.label}</T>
                      <T size={12.5} tone={color.grey} style={{ lineHeight: 17 }}>{m.sub}</T>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {duelMode === 'count' ? (
              <View style={{ gap: 10 }}>
                <Label>What you’re counting</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {DUEL_UNITS.map((u) => <Chip key={u} label={u.charAt(0).toUpperCase() + u.slice(1)} on={unitPick === u} onPress={() => setUnitPick(u)} />)}
                  <Chip label="Write your own" on={unitPick === 'custom'} onPress={() => setUnitPick('custom')} />
                </View>
                {unitPick === 'custom' ? (
                  <TextInput
                    value={customUnit}
                    onChangeText={setCustomUnit}
                    placeholder="hot dogs"
                    placeholderTextColor={color.muted}
                    maxLength={24}
                    autoCapitalize="none"
                    style={{ height: 48, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 16, ...font.regular, fontSize: 15, color: color.ink, ...shadow.card }}
                  />
                ) : null}
              </View>
            ) : null}

            <View style={{ gap: 10 }}>
              <Label>Riding on it</Label>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Chip label="Winner gets" on={side === 'winner'} onPress={() => pickSide('winner')} />
                <Chip label="Loser gets" on={side === 'loser'} onPress={() => pickSide('loser')} />
                <Chip label="Nothing" on={side === null} onPress={() => pickSide(null)} />
              </View>
              {side ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {(side === 'winner' ? WINNER_GETS : LOSER_GETS).map((t) => <Chip key={t} label={t} on={termsPick === t} onPress={() => setTermsPick(t)} />)}
                  <Chip label="Write your own" on={termsPick === 'custom'} onPress={() => setTermsPick('custom')} />
                </View>
              ) : null}
              {side && termsPick === 'custom' ? (
                <TextInput
                  value={customTerms}
                  onChangeText={setCustomTerms}
                  placeholder={side === 'winner' ? 'Picks the movie' : 'Does the dishes for a week'}
                  placeholderTextColor={color.muted}
                  maxLength={80}
                  style={{ height: 48, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 16, ...font.regular, fontSize: 15, color: color.ink, ...shadow.card }}
                />
              ) : null}
            </View>
          </View>
        ) : null}

        {stake === 'solo' && list.length > 0 ? (
          <View style={{ gap: 10 }}>
            <Label>Who confirms you did it</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {list.map((p) => (
                <Chip key={p.id} label={firstName(p.display_name)} on={verifierId === p.id} onPress={() => setVerifierPick(p.id)} />
              ))}
            </View>
          </View>
        ) : null}

        {needsPartner && list.length > 0 ? (
          <View style={{ gap: 10 }}>
            <Label>{stake === 'duel' ? 'Duel with' : 'Pot with'}</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {list.map((p) => (
                <Chip key={p.id} label={firstName(p.display_name)} on={partnerId === p.id} onPress={() => setStakePartner(p.id)} />
              ))}
            </View>
            <T size={12} tone={color.grey} style={{ paddingHorizontal: 4 }}>
              {stake === 'duel'
                ? `${confirmerName} has to accept. You both do it, and duels can’t be moved.`
                : `${confirmerName} has to accept before any money is held.`}
            </T>
          </View>
        ) : null}

        <InfoPanel text={rule} footnote={needsMoney ? refundLine(confirmerName) : undefined} />

        {c ? (
          <Pressable accessibilityRole="button" onPress={endIt} disabled={!!busy} style={{ alignSelf: 'center', minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' }}>
            <T size={14} weight="medium" tone={color.danger}>{busy === 'end' ? 'Ending…' : 'End commitment'}</T>
          </Pressable>
        ) : null}
      </ScrollView>

      {/* By the Commit button, so it's seen even when the form is scrolled. */}
      <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 10 }}>
        <ErrorText>{error}</ErrorText>
        {c && locked ? (
          <>
            {approverId ? (
              <Button label={`Ask ${approverName} to OK it`} busy={busy === 'save'} disabled={busy === 'move'} onPress={() => commit(false)} />
            ) : null}
            {movesLeft > 0 ? (
              <Button
                label={`Use a move (${movesLeft} left)`}
                kind={approverId ? 'secondary' : 'primary'}
                height={approverId ? 50 : 54}
                busy={busy === 'move'}
                disabled={busy === 'save'}
                onPress={() => commit(true)}
              />
            ) : null}
            {!approverId && movesLeft === 0 ? <Button label="Starts too soon to change" disabled /> : null}
          </>
        ) : (
          <Button
            label={needsMoney && !profile?.has_payment_method ? (c ? 'Add card and save' : 'Add card and commit') : c ? 'Save changes' : 'Commit'}
            busy={busy === 'save'}
            onPress={() => commit()}
          />
        )}
      </View>
    </Screen>
  );
}
