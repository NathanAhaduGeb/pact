import { useMemo, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useStripe } from '@stripe/stripe-react-native';
import { DayPicker, Field, StakePicker, TimeField } from '@/components/form';
import { Button, Chip, ErrorText, InfoPanel, Label, Screen, T } from '@/components/ui';
import { api, type PartnerSummary } from '@/lib/api';
import { firstName, isoDate, money, PUNISHMENTS, refundLine, repeatLabel, stakeRule } from '@/lib/format';
import { addCard } from '@/lib/payments';
import { useSession } from '@/lib/session';
import { callFunction, supabase } from '@/lib/supabase';
import { color, font, shadow } from '@/lib/theme';
import type { StakeKind } from '@/lib/types';
import { useLoad } from '@/lib/useLoad';

const AMOUNTS = [500, 1000, 2000, 5000];

function at(hour: number, minute = 0): Date {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d;
}

function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function NewCommitment() {
  const router = useRouter();
  const stripe = useStripe();
  const { profile, refreshProfile } = useSession();
  const { data: partners } = useLoad<PartnerSummary[]>(() => api.partners(), []);

  const [title, setTitle] = useState('');
  const [start, setStart] = useState(at(21));
  const [end, setEnd] = useState(at(22));
  const [days, setDays] = useState([true, true, true, true, true, true, true]);
  const [viewers, setViewers] = useState<string[]>([]);
  const [stake, setStake] = useState<StakeKind>('none');
  const [cents, setCents] = useState(1000);
  const [stakePartner, setStakePartner] = useState<string | null>(null);
  const [verifierPick, setVerifierPick] = useState<string | null>(null);
  const [punishmentId, setPunishmentId] = useState<string>('coffee');
  const [customPunishment, setCustomPunishment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = partners ?? [];
  const repeat = days.map((on, i) => (on ? i + 1 : 0)).filter(Boolean);
  const needsPartner = stake === 'pot' || stake === 'duel';
  const needsMoney = stake === 'solo' || stake === 'pot';
  const partnerId = needsPartner ? stakePartner ?? viewers[0] ?? list[0]?.id ?? null : null;
  // My money still needs someone else to confirm it was done.
  const verifierId = stake === 'solo' ? verifierPick ?? viewers[0] ?? list[0]?.id ?? null : null;
  const confirmerId = stake === 'solo' ? verifierId : partnerId;
  const confirmerName = firstName(list.find((p) => p.id === confirmerId)?.display_name ?? 'your partner');
  const punishmentPhrase = punishmentId === 'custom'
    ? customPunishment.trim()
    : PUNISHMENTS.find((p) => p.id === punishmentId)?.phrase ?? '';
  const rule = useMemo(() => stakeRule(stake, cents, confirmerName, punishmentPhrase), [stake, cents, confirmerName, punishmentPhrase]);

  const toggleViewer = (id: string) =>
    setViewers((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));

  const commit = async () => {
    setError(null);
    if (title.trim().length === 0) {
      setError('Say what you’re committing to.');
      return;
    }
    if ((needsPartner && !partnerId) || (stake === 'solo' && !verifierId)) {
      setError('This needs a partner to confirm it. Invite someone first.');
      return;
    }
    if (stake === 'duel' && !punishmentPhrase) {
      setError('Write the punishment for the duel.');
      return;
    }
    setBusy(true);
    try {
      if (needsMoney && !profile?.has_payment_method) {
        const added = await addCard(stripe);
        if (!added) {
          setBusy(false);
          return;
        }
        await refreshProfile();
      }
      // A one-off happens today if there's still time, otherwise tomorrow.
      const onceDate = new Date();
      if (start.getHours() * 60 + start.getMinutes() <= onceDate.getHours() * 60 + onceDate.getMinutes()) {
        onceDate.setDate(onceDate.getDate() + 1);
      }
      const { error: err } = await supabase.rpc('create_commitment', {
        p_title: title.trim(),
        p_start: hhmm(start),
        p_end: hhmm(end),
        p_repeat: repeat,
        p_once: repeat.length === 0 ? isoDate(onceDate) : null,
        p_viewers: viewers,
        p_stake_kind: stake,
        p_stake_cents: needsMoney ? cents : 0,
        p_stake_partner: partnerId,
        p_verifier: verifierId,
        p_punishment: stake === 'duel' ? punishmentPhrase : null,
      });
      if (err) throw new Error(err.message);
      if (needsMoney) await callFunction('stakes', { action: 'place' }).catch(() => undefined);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save that. Try again.');
      setBusy(false);
    }
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ paddingTop: 8, paddingHorizontal: 16, paddingBottom: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Pressable onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center', width: 64 }}>
          <T weight="medium" tone={color.grey}>Cancel</T>
        </Pressable>
        <T weight="semibold" size={17}>New commitment</T>
        <View style={{ width: 64 }} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 18 }} keyboardShouldPersistTaps="handled">
        <Field label="Commitment">
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Read 30 pages"
            placeholderTextColor={color.muted}
            maxLength={80}
            returnKeyType="done"
            style={{ height: 52, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 16, fontFamily: font.semibold, fontSize: 17, color: color.ink, ...shadow.card }}
          />
        </Field>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Field label="Starts"><TimeField label="Starts" value={start} onChange={setStart} /></Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Ends"><TimeField label="Ends" value={end} onChange={setEnd} /></Field>
          </View>
        </View>

        <Field label="Repeats" right={<T weight="semibold" size={13}>{repeatLabel(repeat)}</T>}>
          <DayPicker days={days} onChange={setDays} />
        </Field>

        <Field label="Who sees it">
          {list.length === 0 ? (
            <Pressable onPress={() => router.push('/invite')}>
              <T tone={color.grey}>No partners yet. <T weight="semibold">Invite someone</T></T>
            </Pressable>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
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
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {AMOUNTS.map((a) => <Chip key={a} label={money(a)} on={cents === a} onPress={() => setCents(a)} />)}
            </View>
          </View>
        ) : null}

        {stake === 'duel' ? (
          <View style={{ gap: 10 }}>
            <Label>Loser’s punishment</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {PUNISHMENTS.map((p) => <Chip key={p.id} label={p.label} on={punishmentId === p.id} onPress={() => setPunishmentId(p.id)} />)}
            </View>
            {punishmentId === 'custom' ? (
              <TextInput
                value={customPunishment}
                onChangeText={setCustomPunishment}
                placeholder="cooks the other dinner"
                placeholderTextColor={color.muted}
                maxLength={80}
                style={{ height: 48, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 16, fontFamily: font.regular, fontSize: 15, color: color.ink, ...shadow.card }}
              />
            ) : null}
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
        <ErrorText>{error}</ErrorText>
      </ScrollView>

      <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8 }}>
        <Button label={needsMoney && !profile?.has_payment_method ? 'Add card and commit' : 'Commit'} busy={busy} onPress={commit} />
      </View>
    </Screen>
  );
}
