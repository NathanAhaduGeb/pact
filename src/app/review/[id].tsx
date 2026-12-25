import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Avatar, Button, Details, ErrorText, InfoPanel, Loading, Row, Screen, T } from '@/components/ui';
import { api, type EditChanges, type EditRequest } from '@/lib/api';
import { clockFromTime, duelShort, firstName, fromIso, longDate, repeatLabel, stakeShort } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { callFunction } from '@/lib/supabase';
import { color } from '@/lib/theme';
import type { Commitment } from '@/lib/types';
import { useLoad } from '@/lib/useLoad';

// A partner wants to change a commitment that starts within 4 hours; the person who confirms it decides.
// The id is the commitment's.
export default function ReviewChange() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const me = useUserId();
  const { data, loading, error, reload } = useLoad<EditRequest | null>(
    async () => (await api.editRequests(me)).find((e) => e.commitment_id === id) ?? null,
    [id, me],
  );
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!data) {
    return (
      <Screen style={{ padding: 20 }}>
        {loading ? <Loading /> : error ? <ErrorText onRetry={reload}>{error}</ErrorText> : <T tone={color.grey}>This change has already been answered.</T>}
      </Screen>
    );
  }
  const name = firstName(data.requester?.display_name ?? 'Your friend');
  const rows = data.commitment ? changedRows(data.commitment, data.changes, me) : [];

  const answer = async (approve: boolean) => {
    setBusy(approve ? 'yes' : 'no');
    setActionError(null);
    try {
      await callFunction('edit-commitment', { action: 'answer', edit_id: data.id, approve });
      router.back();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'That didn’t go through.');
      setBusy(null);
    }
  };

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingTop: 20, flexDirection: 'row' }}>
        <Pressable onPress={() => router.back()} style={{ minHeight: 44, justifyContent: 'center' }}>
          <T weight="medium" tone={color.grey}>Not now</T>
        </Pressable>
      </View>
      <View style={{ alignItems: 'center', paddingTop: 12, gap: 14 }}>
        <Avatar name={data.requester?.display_name ?? ''} tone={data.requester?.tone} size={64} />
        <T weight="semibold" size={26} style={{ textAlign: 'center', lineHeight: 31 }}>
          {name} wants to change “{data.commitment?.title ?? data.changes.title}”
        </T>
      </View>

      <Details style={{ marginTop: 24 }}>
        {rows.length === 0 ? (
          <Row first><T tone={color.grey}>Nothing you can see is different.</T></Row>
        ) : rows.map((r, i) => (
          <Row key={r.label} first={i === 0}>
            <T tone={color.grey}>{r.label}</T>
            <View style={{ flexShrink: 1, alignItems: 'flex-end', gap: 2 }}>
              <T size={13} tone={color.soft} style={{ textDecorationLine: 'line-through', textAlign: 'right' }}>{r.before}</T>
              <T weight="semibold" style={{ textAlign: 'right' }}>{r.after}</T>
            </View>
          </Row>
        ))}
      </Details>
      <View style={{ marginTop: 12 }}>
        <InfoPanel text={`It starts within 4 hours, so it only changes if you say yes. Today’s keeps its time either way; a new time starts tomorrow.`} />
      </View>
      <View style={{ marginTop: 10 }}><ErrorText>{actionError}</ErrorText></View>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 10, paddingBottom: 8 }}>
        <Button label="Approve" busy={busy === 'yes'} disabled={busy === 'no'} onPress={() => answer(true)} />
        <Button label="Turn it down" kind="secondary" height={50} busy={busy === 'no'} disabled={busy === 'yes'} onPress={() => answer(false)} />
      </View>
    </Screen>
  );
}

// What's different, as "before" and "after" lines a person can read.
function changedRows(c: Commitment, n: EditChanges, me: string): { label: string; before: string; after: string }[] {
  const rows: { label: string; before: string; after: string }[] = [];
  const add = (label: string, before: string, after: string) => {
    if (before !== after) rows.push({ label, before, after });
  };
  const time = (s: string, e: string) => `${clockFromTime(s)} – ${clockFromTime(e)}`;
  const day = (iso: string | null) => (iso ? longDate(fromIso(iso)) : 'Not set');
  const onIt = (x: Pick<Commitment, 'stake_kind' | 'stake_cents' | 'duel_mode' | 'duel_unit' | 'duel_side' | 'duel_terms'>) =>
    x.stake_kind === 'duel' ? duelShort(x) : stakeShort(x.stake_kind, x.stake_cents);
  const who = (id: string | null) => (!id ? 'Nobody' : id === me ? 'You' : 'Someone else');

  add('Title', c.title, n.title);
  add('Time', time(c.start_time, c.end_time), time(n.start, n.end));
  add('Repeats', repeatLabel(c.repeat_days), repeatLabel(n.repeat));
  add(n.repeat.length > 0 ? 'Starting' : 'Date', day(c.once_date ?? c.starts_on), day(n.once ?? n.starts_on));
  add('On it', onIt(c), onIt(n));
  const confirmer = (k: string, partner: string | null, verifier: string | null) => (k === 'solo' ? verifier : k === 'none' ? null : partner);
  add('Confirmed by', who(confirmer(c.stake_kind, c.stake_partner, c.verifier)), who(confirmer(n.stake_kind, n.stake_partner, n.verifier)));
  return rows;
}
