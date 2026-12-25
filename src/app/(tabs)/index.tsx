import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dockClearance } from '@/components/Dock';
import { BellIcon, PlusIcon, RepeatIcon } from '@/components/icons';
import { SunTint } from '@/components/live';
import { ResultMark } from '@/components/marks';
import { Rock } from '@/components/rock';
import { Avatar, Button, Card, Chip, ErrorText, Label, Loading, Screen, T } from '@/components/ui';
import { AccountButton } from '@/components/AccountButton';
import { api, type ConfirmRequest, type DayItem, type EditRequest, type PartnerSummary, type StakeInvite } from '@/lib/api';
import { MONEY_ON } from '@/lib/flags';
import { audience, cadence, clock, clockFromTime, fromIso, countdown, duelShort, duelTerms, firstName, initials, isoDate, joinNames, longDate, money, stakeShort } from '@/lib/format';
import { useSession, useUserId } from '@/lib/session';
import { color, shadow, headingFont } from '@/lib/theme';
import type { Commitment, Stats } from '@/lib/types';
import { useLoad, useNow } from '@/lib/useLoad';

type Filter = 'all' | 'open' | 'money';

interface TodayData {
  items: DayItem[];
  partners: PartnerSummary[];
  stats: Stats;
  invites: StakeInvite[];
  confirms: ConfirmRequest[];
  edits: EditRequest[];
  mine: Commitment[];
  unread: number;
}

export default function Today() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useUserId();
  const { profile } = useSession();
  const now = useNow(30000);
  const [filter, setFilter] = useState<Filter>('open');
  const today = isoDate(new Date(now));

  const { data, error, loading, reload } = useLoad<TodayData>(async () => {
    const [items, partners, stats, invites, confirms, edits, mine, unread] = await Promise.all([
      api.day(today),
      api.partners(),
      api.stats(),
      api.stakeInvites(),
      api.confirmations(),
      api.editRequests(me),
      api.myCommitments(me),
      api.unread(me),
    ]);
    return { items, partners, stats, invites, confirms, edits, mine, unread };
  }, [today, me]);

  // A badge change nobody has shown yet: open the moment once.
  const badgeShown = useRef(false);
  const stats = data?.stats;
  useEffect(() => {
    if (!stats?.tier_seen) return;
    if (stats.tier === stats.tier_seen) {
      badgeShown.current = false;
      return;
    }
    if (badgeShown.current) return;
    badgeShown.current = true;
    router.push('/badge');
  }, [stats?.tier, stats?.tier_seen, router]);

  // A run carried over from yesterday can expire while Today stays focused.
  const items = (data?.items ?? []).filter((item) =>
    item.occurrence.local_date === today || now < Date.parse(item.occurrence.ends_at) + 3600_000,
  );
  const live = items.find(
    (i) => i.mine.result === 'open' && i.occurrence.status === 'open' && now >= Date.parse(i.occurrence.starts_at) && now < Date.parse(i.occurrence.ends_at),
  );
  // Duels carry no money, so only My money and Shared pot count as "with money".
  const hasMoney = (i: DayItem) => i.commitment.stake_kind === 'solo' || i.commitment.stake_kind === 'pot';
  // Checked in but not confirmed yet is still open: it isn't settled.
  const isOpen = (i: DayItem) => i.mine.result === 'open' || i.mine.result === 'claimed';
  const matches = (i: DayItem) => (filter === 'all' ? true : filter === 'open' ? isOpen(i) : hasMoney(i));
  const shown = items.filter((i) => i !== live && matches(i));
  const counts = {
    all: items.length,
    open: items.filter(isOpen).length,
    money: items.filter(hasMoney).length,
  };
  const kept = items.filter((i) => i.mine.result === 'kept').length;
  // Mine that don't run today, by the next day they do: a dated one-off, or a repeat on other days.
  const upcoming = (data?.mine ?? [])
    .map((c) => ({ c, on: nextRunAfter(c, today) }))
    .filter((u): u is { c: Commitment; on: string } => !!u.on)
    .sort((a, b) => a.on.localeCompare(b.on) || a.c.start_time.localeCompare(b.c.start_time));

  return (
    <View style={{ flex: 1, backgroundColor: color.paper }}>
    <SunTint />
    <Screen style={{ backgroundColor: 'transparent' }}>
      {/* flexGrow + the spacer below keep the footer at the bottom on a short day; on a long one it ends the list. */}
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: dockClearance(insets.bottom) }} showsVerticalScrollIndicator={false}>
        <View style={{ paddingTop: 14, paddingLeft: 20, paddingRight: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <View style={{ gap: 2, flexShrink: 1 }}>
            <T size={13} tone={color.grey}>{longDate(new Date(now))}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 }}>
              <T weight="semibold" size={34} style={{ ...headingFont, letterSpacing: -0.8, lineHeight: 38 }}>Today</T>
              {items.length ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 5 }}>
                  <Rock width={23} />
                  <T weight="medium" size={13} tone={color.grey} style={{ fontVariant: ['tabular-nums'] }}>{kept} of {items.length} kept</T>
                </View>
              ) : null}
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 2 }}>
            <Pressable
              accessibilityLabel={data?.unread ? `Activity, ${data.unread} new` : 'Activity'}
              onPress={() => router.push('/activity')}
              hitSlop={4} // 44 to tap, half the gap to the button beside it
              style={[{ width: 36, height: 36, borderRadius: 18, backgroundColor: color.card, alignItems: 'center', justifyContent: 'center' }, shadow.card]}
            >
              <BellIcon />
              {data?.unread ? (
                <View style={{ position: 'absolute', top: 7, right: 8, width: 7, height: 7, borderRadius: 4, backgroundColor: color.solid, borderWidth: 2, borderColor: color.card }} />
              ) : null}
            </Pressable>
            <AccountButton initials={initials(profile?.display_name ?? '')} onPress={() => router.push('/account')} />
          </View>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingTop: 16, paddingLeft: 20, paddingRight: 16, gap: 14 }}>
          {(data?.partners ?? []).map((p) => (
            <Pressable key={p.id} onPress={() => router.push({ pathname: '/partner/[id]', params: { id: p.id } })} style={{ width: 62, alignItems: 'center', gap: 6 }}>
              {/* On something right now: the story ring. Otherwise the thin grey ring, same size. */}
              {p.live ? (
                <View style={{ width: 62, height: 62, alignItems: 'center', justifyContent: 'center' }}>
                  <Avatar name={p.display_name} tone={p.tone} size={52} ring="story" />
                </View>
              ) : (
                <View style={{ width: 62, height: 62, borderRadius: 31, borderWidth: 1, borderColor: color.hairline, alignItems: 'center', justifyContent: 'center' }}>
                  <Avatar name={p.display_name} tone={p.tone} size={52} />
                </View>
              )}
              <T weight={p.live ? 'semibold' : 'medium'} size={12} numberOfLines={1}>{firstName(p.display_name)}</T>
            </Pressable>
          ))}
          <Pressable onPress={() => router.push('/invite')} style={{ width: 62, alignItems: 'center', gap: 6 }}>
            <View style={{ width: 62, height: 62, borderRadius: 31, borderWidth: 1, borderColor: color.outline, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: color.card, alignItems: 'center', justifyContent: 'center' }}>
                <PlusIcon tint={color.grey} size={18} />
              </View>
            </View>
            <T weight="medium" size={12} tone={color.grey}>Invite</T>
          </Pressable>
        </ScrollView>

        {loading && !data ? <View style={{ height: 240 }}><Loading /></View> : null}
        <View style={{ paddingHorizontal: 16, paddingTop: 8 }}><ErrorText onRetry={reload}>{error}</ErrorText></View>

        {(data?.confirms ?? []).map((req) => (
          <Pressable key={`${req.occurrence_id}-${req.user_id}`} onPress={() => router.push({ pathname: '/confirm/[id]', params: { id: req.occurrence_id, user: req.user_id } })}>
            <Card big style={{ marginHorizontal: 16, marginTop: 14, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={req.name} tone={req.tone} size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="semibold">Did {firstName(req.name)} keep it?</T>
                <T size={13} tone={color.grey} numberOfLines={1}>“{req.title}” · checked in {clock(new Date(req.checked_at))}</T>
              </View>
              <View style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: color.fill, justifyContent: 'center' }}>
                <T weight="semibold" size={14}>Confirm</T>
              </View>
            </Card>
          </Pressable>
        ))}

        {(data?.edits ?? []).map((e) => (
          <Pressable key={e.id} onPress={() => router.push({ pathname: '/review/[id]', params: { id: e.commitment_id } })}>
            <Card big style={{ marginHorizontal: 16, marginTop: 14, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={e.requester?.display_name ?? ''} tone={e.requester?.tone} size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="semibold">{firstName(e.requester?.display_name ?? 'Your friend')} wants to change it</T>
                <T size={13} tone={color.grey} numberOfLines={1}>“{e.commitment?.title ?? e.changes.title}” · starts soon</T>
              </View>
              <View style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: color.fill, justifyContent: 'center' }}>
                <T weight="semibold" size={14}>Review</T>
              </View>
            </Card>
          </Pressable>
        ))}

        {(data?.invites ?? []).map((inv) => (
          <Pressable key={inv.commitment.id} onPress={() => router.push({ pathname: '/stake/[id]', params: { id: inv.commitment.id } })}>
            <Card big style={{ marginHorizontal: 16, marginTop: 14, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={inv.owner_name} tone={inv.owner_tone} size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="semibold">{firstName(inv.owner_name)} wants you in a {inv.commitment.stake_kind === 'duel' ? 'duel' : 'pot'}</T>
                <T size={13} tone={color.grey} numberOfLines={1}>“{inv.commitment.title}” · {inv.commitment.stake_kind === 'duel' ? [duelShort(inv.commitment), duelTerms(inv.commitment.duel_side, inv.commitment.duel_terms)].filter(Boolean).join(' · ') : stakeShort(inv.commitment.stake_kind, inv.commitment.stake_cents)}</T>
              </View>
              <View style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: color.fill, justifyContent: 'center' }}>
                <T weight="semibold" size={14}>Review</T>
              </View>
            </Card>
          </Pressable>
        ))}

        {data ? (
          <View style={{ flexDirection: 'row', gap: 8, paddingTop: 14, paddingLeft: 20, paddingRight: 16 }}>
            <Chip label={`Open ${counts.open}`} on={filter === 'open'} onPress={() => setFilter('open')} />
            {MONEY_ON ? <Chip label={`With money ${counts.money}`} on={filter === 'money'} onPress={() => setFilter('money')} /> : null}
            <Chip label={`All ${counts.all}`} on={filter === 'all'} onPress={() => setFilter('all')} />
          </View>
        ) : null}

        {live && matches(live) ? <LiveCard item={live} now={now} partners={data?.partners ?? []} onPress={() => router.push({ pathname: '/commitment/[id]', params: { id: live.occurrence.id } })} /> : null}

        {shown.length > 0 ? (
          <Card big style={{ marginHorizontal: 16, marginTop: 12, overflow: 'hidden' }}>
            {shown.map((item, i) => (
              <Pressable
                key={item.occurrence.id}
                onPress={() => router.push({ pathname: '/commitment/[id]', params: { id: item.occurrence.id } })}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  paddingVertical: 14,
                  paddingLeft: 20,
                  paddingRight: 18,
                  borderTopWidth: i === 0 ? 0 : 0.5,
                  borderTopColor: color.hairline,
                  backgroundColor: pressed ? 'rgba(17,17,17,0.03)' : 'transparent',
                })}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <T weight="semibold" size={17} tone={item.mine.result === 'kept' ? color.grey : color.ink} numberOfLines={1}>{item.commitment.title}</T>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    {/* The repeat arrow means every day (all seven), not just any repeat. */}
                    {item.mine.result === 'open' && new Set(item.commitment.repeat_days).size === 7 ? <View style={{ marginRight: 5 }}><RepeatIcon /></View> : null}
                    <T size={13} tone={color.grey} numberOfLines={1} style={{ flexShrink: 1 }}>{subLine(item, now)}</T>
                  </View>
                </View>
                <ResultMark kind={item.mine.result === 'claimed' ? 'waiting' : item.mine.result} />
              </Pressable>
            ))}
          </Card>
        ) : null}

        {/* Open is the default view, so once everything's settled say so rather than show nothing. */}
        {data && items.length > 0 && shown.length === 0 && !(live && matches(live)) ? (
          <T tone={color.grey} style={{ paddingTop: 16, paddingHorizontal: 20 }}>
            {filter === 'open' ? 'Nothing left open today.' : 'Nothing with money on it today.'}
          </T>
        ) : null}

        {upcoming.length > 0 ? (
          <View style={{ marginHorizontal: 16, marginTop: 22, gap: 10 }}>
            <Label>Coming up</Label>
            <Card big style={{ overflow: 'hidden' }}>
              {upcoming.map(({ c, on }, i) => (
                <Pressable
                  key={c.id}
                  accessibilityHint="Opens it to edit"
                  onPress={() => router.push({ pathname: '/commitment/new', params: { edit: c.id } })}
                  style={({ pressed }) => ({
                    gap: 3,
                    paddingVertical: 14,
                    paddingLeft: 20,
                    paddingRight: 18,
                    borderTopWidth: i === 0 ? 0 : 0.5,
                    borderTopColor: color.hairline,
                    backgroundColor: pressed ? 'rgba(17,17,17,0.03)' : 'transparent',
                  })}
                >
                  <T weight="semibold" size={17} numberOfLines={1}>{c.title}</T>
                  <T size={13} tone={color.grey} numberOfLines={1}>{[whenLabel(on, today), clockFromTime(c.start_time), cadence(c)].filter(Boolean).join(' · ')}</T>
                </Pressable>
              ))}
            </Card>
          </View>
        ) : null}

        {data && items.length === 0 ? (
          <Card big style={{ marginHorizontal: 16, marginTop: 14, padding: 22, gap: 6 }}>
            <T weight="semibold" size={17}>Nothing on today</T>
            <T tone={color.grey} style={{ lineHeight: 21 }}>Make a commitment and choose who sees it. They’ll know whether you kept it.</T>
          </Card>
        ) : null}

        <View style={{ flexGrow: 1, minHeight: 24 }} />
        <View style={{ paddingTop: 12, paddingBottom: 12, paddingLeft: 20, paddingRight: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ gap: 2 }}>
            <T size={13} tone={color.grey}>{data?.stats.streak ?? 0}-day streak</T>
          </View>
          <Button label="Commit" height={50} icon={<PlusIcon />} onPress={() => router.push('/commitment/new')} style={{ paddingLeft: 18 }} />
        </View>
      </ScrollView>
    </Screen>
    </View>
  );
}

// The next day after today a commitment runs ("YYYY-MM-DD"), or null if it runs today or is over.
function nextRunAfter(c: Commitment, today: string): string | null {
  if (c.repeat_days.length === 0) return c.once_date && c.once_date > today ? c.once_date : null;
  const from = fromIso(c.starts_on && c.starts_on > today ? c.starts_on : today);
  for (let i = 0; i < 7; i++) {
    const d = new Date(from);
    d.setDate(from.getDate() + i);
    if (c.repeat_days.includes(((d.getDay() + 6) % 7) + 1)) {
      const iso = isoDate(d);
      return iso === today ? null : iso;
    }
  }
  return null;
}

// "Tomorrow" / "Friday 12 December".
function whenLabel(iso: string, today: string): string {
  const t = fromIso(today);
  t.setDate(t.getDate() + 1);
  return iso === isoDate(t) ? 'Tomorrow' : longDate(fromIso(iso));
}

function subLine(item: DayItem, now: number): string {
  const c = item.commitment;
  const viewers = audience(item.viewers, item.circles);
  const who = viewers.length ? joinNames(viewers) : null;
  if (item.mine.result === 'kept') {
    const at = item.mine.checked_at ? clock(new Date(item.mine.checked_at)) : '';
    return `Kept at ${at}${who ? ` · ${who} saw it` : ''}`;
  }
  if (item.mine.result === 'missed') return `Missed${who ? ` · ${who} saw it` : ''}`;
  if (item.mine.result === 'claimed') return 'Waiting for confirmation';
  if (now >= Date.parse(item.occurrence.ends_at) + 3600_000) return 'Check-in closed';
  // Open: the start time, who's watching (a duel names the other person), then the money on it.
  // "Starts 9:00pm · Sam and Priya · $10 on it".
  const parts: string[] = [];
  const starts = Date.parse(item.occurrence.starts_at);
  parts.push(now < starts ? `Starts ${clock(new Date(starts))}` : `By ${clock(new Date(item.occurrence.ends_at))}`);
  const duel = c.stake_kind === 'duel' && item.opponent;
  if (duel) parts.push(`Duel with ${firstName(item.opponent as string)}`);
  else if (who) parts.push(who);
  if (c.stake_kind === 'solo' || c.stake_kind === 'pot') parts.push(`${money(c.stake_kind === 'solo' ? c.stake_cents : c.stake_cents * 2)} on it`);
  return parts.join(' · ');
}

function LiveCard({ item, now, partners, onPress }: { item: DayItem; now: number; partners: PartnerSummary[]; onPress: () => void }) {
  const start = Date.parse(item.occurrence.starts_at);
  const end = Date.parse(item.occurrence.ends_at);
  const progress = Math.min(1, Math.max(0, (now - start) / (end - start)));
  const c = item.commitment;
  const viewers = audience(item.viewers, item.circles);
  const otherName = c.stake_kind === 'pot' || c.stake_kind === 'duel' ? (item.opponent ?? item.viewers[0] ?? null) : null;
  const otherFace = otherName ? partners.find((p) => p.display_name === otherName || firstName(p.display_name) === firstName(otherName)) : undefined;
  const moneyLine = useMemo(() => {
    if (c.stake_kind === 'none') return null;
    if (c.stake_kind === 'solo') return `${money(c.stake_cents)} on it`;
    const other = firstName(otherName ?? 'your friend');
    return c.stake_kind === 'duel' ? `Duel with ${other}` : `${money(c.stake_cents * 2)} pot with ${other}`;
  }, [c, otherName]);

  return (
    <Pressable onPress={onPress} accessibilityLabel={`${c.title}, happening now`}>
      <Card big style={{ marginHorizontal: 16, marginTop: 14, padding: 20, gap: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ gap: 4, flex: 1 }}>
            <T weight="semibold" size={20} numberOfLines={2}>{c.title}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              <T size={14} tone={color.grey}>{`${clock(new Date(start))} – ${clock(new Date(end))}`}</T>
              {viewers.length ? <T size={14} tone={color.grey}>{` · ${joinNames(viewers)} ${viewers.length === 1 ? 'sees' : 'see'} it`}</T> : null}
            </View>
          </View>
          <T weight="medium" size={28} style={{ marginTop: 12, fontVariant: ['tabular-nums'] }}>{countdown(end - now)}</T>
        </View>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: color.track }}>
          <View style={{ width: `${progress * 100}%`, height: 6, borderRadius: 3, backgroundColor: color.solid }} />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
            {otherFace ? <Avatar name={otherFace.display_name} tone={otherFace.tone} size={24} /> : null}
            <T size={13} tone={color.grey} style={{ flexShrink: 1 }}>{moneyLine ?? 'Just your word on it'}</T>
          </View>
          <View style={{ height: 40, paddingHorizontal: 20, borderRadius: 20, backgroundColor: color.fill, justifyContent: 'center' }}>
            <T weight="semibold">Check in</T>
          </View>
        </View>
      </Card>
    </Pressable>
  );
}
