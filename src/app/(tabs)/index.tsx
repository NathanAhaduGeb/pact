import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BellIcon, PlusIcon, RepeatIcon } from '@/components/icons';
import { ResultMark } from '@/components/marks';
import { Avatar, Button, Card, Chip, ErrorText, Loading, Screen, T } from '@/components/ui';
import { api, type ConfirmRequest, type DayItem, type PartnerSummary, type StakeInvite } from '@/lib/api';
import { cadence, clock, countdown, firstName, initials, isoDate, joinNames, longDate, money, stakeShort } from '@/lib/format';
import { useSession, useUserId } from '@/lib/session';
import { color, shadow } from '@/lib/theme';
import type { Stats } from '@/lib/types';
import { useLoad, useNow } from '@/lib/useLoad';

type Filter = 'all' | 'open' | 'money';

interface TodayData {
  items: DayItem[];
  partners: PartnerSummary[];
  stats: Stats;
  invites: StakeInvite[];
  confirms: ConfirmRequest[];
  unread: number;
}

export default function Today() {
  const router = useRouter();
  const me = useUserId();
  const { profile } = useSession();
  const now = useNow(30000);
  const [filter, setFilter] = useState<Filter>('all');
  const today = isoDate(new Date(now));

  const { data, error, loading } = useLoad<TodayData>(async () => {
    const [items, partners, stats, invites, confirms, unread] = await Promise.all([
      api.day(today),
      api.partners(),
      api.stats(),
      api.stakeInvites(),
      api.confirmations(),
      api.unread(me),
    ]);
    return { items, partners, stats, invites, confirms, unread };
  }, [today, me]);

  const items = data?.items ?? [];
  const live = items.find(
    (i) => i.mine.result === 'open' && i.occurrence.status === 'open' && now >= Date.parse(i.occurrence.starts_at) && now < Date.parse(i.occurrence.ends_at),
  );
  const rest = items.filter((i) => i !== live);
  const shown = rest.filter((i) =>
    filter === 'all' ? true : filter === 'open' ? i.mine.result === 'open' : i.commitment.stake_kind !== 'none',
  );
  const counts = {
    all: items.length,
    open: items.filter((i) => i.mine.result === 'open').length,
    money: items.filter((i) => i.commitment.stake_kind !== 'none').length,
  };
  const kept = items.filter((i) => i.mine.result === 'kept').length;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
        <View style={{ paddingTop: 14, paddingLeft: 20, paddingRight: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <View style={{ gap: 2 }}>
            <T size={13} tone={color.grey}>{longDate(new Date(now))}</T>
            <T weight="semibold" size={34} style={{ letterSpacing: -0.8, lineHeight: 38 }}>Today</T>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 2 }}>
            <Pressable
              accessibilityLabel={data?.unread ? `Activity, ${data.unread} new` : 'Activity'}
              onPress={() => router.push('/activity')}
              style={[{ width: 36, height: 36, borderRadius: 18, backgroundColor: color.card, alignItems: 'center', justifyContent: 'center' }, shadow.card]}
            >
              <BellIcon />
              {data?.unread ? (
                <View style={{ position: 'absolute', top: 7, right: 8, width: 7, height: 7, borderRadius: 4, backgroundColor: color.ink, borderWidth: 2, borderColor: color.card }} />
              ) : null}
            </Pressable>
            <Pressable
              accessibilityLabel="Your account and settings"
              onPress={() => router.push('/account')}
              style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center' }}
            >
              <T weight="semibold" size={15} tone={color.paper} style={{ letterSpacing: 0.3 }}>{initials(profile?.display_name ?? '')}</T>
            </Pressable>
          </View>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingTop: 16, paddingLeft: 20, paddingRight: 16, gap: 14 }}>
          {(data?.partners ?? []).map((p) => {
            const state = p.live ? 'live' : p.today_open === 0 && p.today_kept > 0 ? 'done' : 'idle';
            return (
              <Pressable key={p.id} onPress={() => router.push({ pathname: '/partner/[id]', params: { id: p.id } })} style={{ width: 62, alignItems: 'center', gap: 6 }}>
                <Avatar name={p.display_name} tone={p.tone} size={62} ring={state === 'live' ? 'live' : 'quiet'} />
                <T weight={state === 'live' ? 'semibold' : 'medium'} size={12} numberOfLines={1}>{firstName(p.display_name)}</T>
              </Pressable>
            );
          })}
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
        <View style={{ paddingHorizontal: 20, paddingTop: 8 }}><ErrorText>{error}</ErrorText></View>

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

        {(data?.invites ?? []).map((inv) => (
          <Pressable key={inv.commitment.id} onPress={() => router.push({ pathname: '/stake/[id]', params: { id: inv.commitment.id } })}>
            <Card big style={{ marginHorizontal: 16, marginTop: 14, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={inv.owner_name} tone={inv.owner_tone} size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="semibold">{firstName(inv.owner_name)} wants you in a {inv.commitment.stake_kind === 'duel' ? 'duel' : 'pot'}</T>
                <T size={13} tone={color.grey} numberOfLines={1}>“{inv.commitment.title}” · {inv.commitment.stake_kind === 'duel' ? `loser ${inv.commitment.punishment ?? 'does a punishment'}` : stakeShort(inv.commitment.stake_kind, inv.commitment.stake_cents)}</T>
              </View>
              <View style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: color.fill, justifyContent: 'center' }}>
                <T weight="semibold" size={14}>Review</T>
              </View>
            </Card>
          </Pressable>
        ))}

        {data ? (
          <View style={{ flexDirection: 'row', gap: 8, paddingTop: 14, paddingLeft: 20, paddingRight: 16 }}>
            <Chip label={`All ${counts.all}`} on={filter === 'all'} onPress={() => setFilter('all')} />
            <Chip label={`Open ${counts.open}`} on={filter === 'open'} onPress={() => setFilter('open')} />
            <Chip label={`With money ${counts.money}`} on={filter === 'money'} onPress={() => setFilter('money')} />
          </View>
        ) : null}

        {live ? <HappeningNow item={live} now={now} onPress={() => router.push({ pathname: '/commitment/[id]', params: { id: live.occurrence.id } })} /> : null}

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
                    {item.mine.result === 'open' && item.commitment.repeat_days.length > 0 ? <View style={{ marginRight: 5 }}><RepeatIcon /></View> : null}
                    <T size={13} tone={color.grey} numberOfLines={1} style={{ flexShrink: 1 }}>{subLine(item, now)}</T>
                  </View>
                </View>
                <ResultMark kind={item.mine.result === 'kept' ? 'kept' : item.mine.result === 'missed' ? 'missed' : 'open'} />
              </Pressable>
            ))}
          </Card>
        ) : null}

        {data && items.length === 0 ? (
          <Card big style={{ marginHorizontal: 16, marginTop: 14, padding: 22, gap: 6 }}>
            <T weight="semibold" size={17}>Nothing on today</T>
            <T tone={color.grey} style={{ lineHeight: 21 }}>Make a commitment and choose who sees it. They'll know whether you kept it.</T>
          </Card>
        ) : null}
      </ScrollView>

      <View style={{ paddingTop: 12, paddingBottom: 12, paddingLeft: 20, paddingRight: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ gap: 2 }}>
          <T weight="semibold">{kept} of {items.length} kept</T>
          <T size={13} tone={color.grey}>{data?.stats.streak ?? 0}-day streak</T>
        </View>
        <Button label="Commit" height={50} icon={<PlusIcon />} onPress={() => router.push('/commitment/new')} style={{ paddingLeft: 18 }} />
      </View>
      <View style={{ height: 96 }} />
    </Screen>
  );
}

function subLine(item: DayItem, now: number): string {
  const c = item.commitment;
  const viewers = item.viewers.map(firstName);
  const who = viewers.length ? joinNames(viewers) : null;
  if (item.mine.result === 'kept') {
    const at = item.mine.checked_at ? clock(new Date(item.mine.checked_at)) : '';
    return `Kept at ${at}${who ? ` · ${who} saw it` : ''}`;
  }
  if (item.mine.result === 'missed') return `Missed${who ? ` · ${who} saw it` : ''}`;
  if (item.mine.result === 'claimed') return 'Waiting for confirmation';
  const parts: string[] = [];
  const cad = cadence(c);
  if (cad) parts.push(cad);
  if (c.stake_kind === 'duel' && item.opponent) parts.push(`duel with ${firstName(item.opponent)}`);
  else if (c.stake_kind === 'solo' || c.stake_kind === 'pot') parts.push(money(c.stake_kind === 'solo' ? c.stake_cents : c.stake_cents * 2) + ' on it');
  const starts = Date.parse(item.occurrence.starts_at);
  parts.push(now < starts ? `starts ${clock(new Date(starts))}` : `by ${clock(new Date(item.occurrence.ends_at))}`);
  if (who) parts.push(who);
  const s = parts.join(' · ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function HappeningNow({ item, now, onPress }: { item: DayItem; now: number; onPress: () => void }) {
  const start = Date.parse(item.occurrence.starts_at);
  const end = Date.parse(item.occurrence.ends_at);
  const progress = Math.min(1, Math.max(0, (now - start) / (end - start)));
  const c = item.commitment;
  const viewers = item.viewers.map(firstName);
  const moneyLine = useMemo(() => {
    if (c.stake_kind === 'none') return null;
    if (c.stake_kind === 'solo') return `${money(c.stake_cents)} on it`;
    const other = firstName(item.opponent ?? (item.viewers[0] ?? 'your partner'));
    return c.stake_kind === 'duel' ? `Duel with ${other}` : `${money(c.stake_cents * 2)} pot with ${other}`;
  }, [c, item.opponent, item.viewers]);

  return (
    <Pressable onPress={onPress} accessibilityLabel={`${c.title}, happening now`}>
      <Card big style={{ marginHorizontal: 16, marginTop: 14, padding: 20, gap: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ gap: 4, flex: 1 }}>
            <T weight="semibold" size={12} tone={color.accent}>Happening now</T>
            <T weight="semibold" size={20} numberOfLines={2}>{c.title}</T>
            <T size={14} tone={color.grey}>
              {clock(new Date(start))} – {clock(new Date(end))}{viewers.length ? ` · ${joinNames(viewers)} ${viewers.length === 1 ? 'sees' : 'see'} it` : ''}
            </T>
          </View>
          <T weight="medium" size={28} style={{ marginTop: 12, fontVariant: ['tabular-nums'] }}>{countdown(end - now)}</T>
        </View>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: color.track }}>
          <View style={{ width: `${progress * 100}%`, height: 6, borderRadius: 3, backgroundColor: color.ink }} />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <T size={13} tone={color.grey}>{moneyLine ?? 'Just your word on it'}</T>
          <View style={{ height: 40, paddingHorizontal: 20, borderRadius: 20, backgroundColor: color.fill, justifyContent: 'center' }}>
            <T weight="semibold">Check in</T>
          </View>
        </View>
      </Card>
    </Pressable>
  );
}
