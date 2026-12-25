import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BackIcon, CheckIcon } from '@/components/icons';
import { Avatar, Card, Chip, ErrorText, Label, Loading, Screen, T } from '@/components/ui';
import { clock, dayLabel, firstName } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { color, type Tone, headingFont } from '@/lib/theme';
import type { ActivityItem } from '@/lib/types';
import { must, useLoad } from '@/lib/useLoad';

type Filter = 'all' | 'partners' | 'money';
type Row = ActivityItem & { actor_profile: { display_name: string; tone: Tone } | null };

export default function Activity() {
  const router = useRouter();
  const me = useUserId();
  const [filter, setFilter] = useState<Filter>('all');
  const { data, error, reload, setData } = useLoad<Row[]>(
    () =>
      must<Row[]>(
        supabase
          .from('activity')
          .select('*, actor_profile:profiles!activity_actor_fkey(display_name, tone)')
          .eq('recipient', me)
          .order('created_at', { ascending: false })
          .limit(80),
      ),
    [me],
  );

  const markAllRead = async () => {
    await supabase.from('activity').update({ read_at: new Date().toISOString() }).eq('recipient', me).is('read_at', null);
    reload();
  };

  const rows = (data ?? []).filter((r) => (filter === 'all' ? true : filter === 'money' ? r.kind === 'money' : r.kind !== 'money'));
  const groups: { label: string; items: Row[] }[] = [];
  for (const r of rows) {
    const label = dayLabel(r.created_at);
    const g = groups.find((x) => x.label === label);
    if (g) g.items.push(r);
    else groups.push({ label, items: [r] });
  }
  const unread = (data ?? []).some((r) => !r.read_at);

  const open = (r: Row) => {
    if (!r.read_at) {
      const read_at = new Date().toISOString();
      setData((all) => all?.map((x) => (x.id === r.id ? { ...x, read_at } : x)) ?? null);
      supabase.from('activity').update({ read_at }).eq('id', r.id).then(() => undefined);
    }
    if (r.kind === 'msg' && r.circle_id) router.push({ pathname: '/chat/[id]', params: { id: r.circle_id, circle: '1' } });
    else if (r.kind === 'msg' && r.actor) router.push({ pathname: '/chat/[id]', params: { id: r.actor } });
    else if (r.kind === 'stake_invite' && r.commitment_id) router.push({ pathname: '/stake/[id]', params: { id: r.commitment_id } });
    else if (r.kind === 'edit_request' && r.commitment_id) router.push({ pathname: '/review/[id]', params: { id: r.commitment_id } });
    else if (r.kind === 'confirm_request' && r.occurrence_id && r.actor) router.push({ pathname: '/confirm/[id]', params: { id: r.occurrence_id, user: r.actor } });
    else if (r.kind === 'badge' && r.actor === r.recipient) router.push('/badge');
    else if (r.kind === 'circle' && r.circle_id) router.push({ pathname: '/circle/[id]', params: { id: r.circle_id } });
    else if (r.occurrence_id) router.push({ pathname: '/commitment/[id]', params: { id: r.occurrence_id } });
    else if (r.actor) router.push({ pathname: '/partner/[id]', params: { id: r.actor } });
  };

  return (
    <Screen>
      <View style={{ paddingHorizontal: 8, paddingTop: 4, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <BackIcon />
        </Pressable>
        <Pressable onPress={markAllRead} disabled={!unread} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
          <T weight="medium" tone={color.grey}>{unread ? 'Mark all read' : 'All read'}</T>
        </Pressable>
      </View>
      <T weight="semibold" size={34} style={{ paddingHorizontal: 20, paddingTop: 4, ...headingFont, letterSpacing: -0.8, lineHeight: 38 }}>Activity</T>
      <View style={{ flexDirection: 'row', gap: 8, paddingTop: 14, paddingLeft: 20 }}>
        <Chip label="All" on={filter === 'all'} onPress={() => setFilter('all')} />
        <Chip label="Friends" on={filter === 'partners'} onPress={() => setFilter('partners')} />
        <Chip label="Money" on={filter === 'money'} onPress={() => setFilter('money')} />
      </View>

      {!data ? (error ? <View style={{ padding: 16 }}><ErrorText onRetry={reload}>{error}</ErrorText></View> : <Loading />) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
          {groups.length === 0 ? (
            <T tone={color.grey} style={{ padding: 20 }}>Nothing yet. When friends keep, move or miss what you can see, it shows up here.</T>
          ) : null}
          {groups.map((g) => (
            <View key={g.label} style={{ marginHorizontal: 16, marginTop: 20, gap: 10 }}>
              <Label>{g.label}</Label>
              <Card style={{ overflow: 'hidden' }}>
                {g.items.map((r, i) => {
                  const system = r.kind === 'money' || r.kind === 'duel' || (r.kind === 'badge' && r.actor === r.recipient);
                  const who = system ? 'pact' : firstName(r.actor_profile?.display_name ?? 'Someone');
                  return (
                    <Pressable
                      key={r.id}
                      onPress={() => open(r)}
                      style={{
                        flexDirection: 'row',
                        gap: 12,
                        alignItems: 'flex-start',
                        paddingVertical: 14,
                        paddingHorizontal: 16,
                        borderTopWidth: i === 0 ? 0 : 0.5,
                        borderTopColor: color.hairline,
                        backgroundColor: r.read_at ? 'transparent' : 'rgba(17,17,17,0.035)',
                      }}
                    >
                      {system || !r.actor_profile ? (
                        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: color.track, borderWidth: 1, borderColor: color.hairline, alignItems: 'center', justifyContent: 'center' }}>
                          {r.kind === 'money' ? <T weight="medium" size={15} tone={color.grey}>$</T> : <CheckIcon tint={color.grey} size={15} width={1.8} />}
                        </View>
                      ) : (
                        <Avatar name={r.actor_profile.display_name} tone={r.actor_profile.tone} size={38} />
                      )}
                      <View style={{ flex: 1, gap: 6 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
                          <T style={{ flex: 1, lineHeight: 20 }}>
                            {system ? null : <T weight="semibold">{who} </T>}
                            <T tone={color.grey}>{system ? r.body.charAt(0).toUpperCase() + r.body.slice(1) : r.body}</T>
                          </T>
                          <T size={12} tone={color.muted} style={{ fontVariant: ['tabular-nums'] }}>{clock(new Date(r.created_at))}</T>
                        </View>
                        {r.note ? (
                          <T size={14} style={{ lineHeight: 20, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: color.hairline }}>{r.note}</T>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </Card>
            </View>
          ))}
        </ScrollView>
      )}
    </Screen>
  );
}
