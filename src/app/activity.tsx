import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BackIcon } from '@/components/icons';
import { Avatar, Card, Chip, ErrorText, Label, Loading, Screen, T } from '@/components/ui';
import { clock, dayLabel, firstName } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { color, type Tone } from '@/lib/theme';
import type { ActivityItem } from '@/lib/types';
import { must, useLoad } from '@/lib/useLoad';

type Filter = 'all' | 'partners' | 'money';
type Row = ActivityItem & { actor_profile: { display_name: string; tone: Tone } | null };

export default function Activity() {
  const router = useRouter();
  const me = useUserId();
  const [filter, setFilter] = useState<Filter>('all');
  const { data, error, reload } = useLoad<Row[]>(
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
    if (r.kind === 'stake_invite' && r.commitment_id) router.push({ pathname: '/stake/[id]', params: { id: r.commitment_id } });
    else if (r.kind === 'confirm_request' && r.occurrence_id && r.actor) router.push({ pathname: '/confirm/[id]', params: { id: r.occurrence_id, user: r.actor } });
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
      <T weight="semibold" size={34} style={{ paddingHorizontal: 20, paddingTop: 4, letterSpacing: -0.8 }}>Activity</T>
      <View style={{ flexDirection: 'row', gap: 8, paddingTop: 14, paddingLeft: 20 }}>
        <Chip label="All" on={filter === 'all'} onPress={() => setFilter('all')} />
        <Chip label="Partners" on={filter === 'partners'} onPress={() => setFilter('partners')} />
        <Chip label="Money" on={filter === 'money'} onPress={() => setFilter('money')} />
      </View>

      {!data ? (error ? <View style={{ padding: 20 }}><ErrorText>{error}</ErrorText></View> : <Loading />) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
          {groups.length === 0 ? (
            <T tone={color.grey} style={{ padding: 20 }}>Nothing yet. When partners keep, move or miss what you can see, it shows up here.</T>
          ) : null}
          {groups.map((g) => (
            <View key={g.label} style={{ marginHorizontal: 16, marginTop: 20, gap: 10 }}>
              <Label>{g.label}</Label>
              <Card style={{ overflow: 'hidden' }}>
                {g.items.map((r, i) => {
                  const who = r.kind === 'money' || r.kind === 'punishment' ? 'ledger' : firstName(r.actor_profile?.display_name ?? 'Someone');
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
                      {(r.kind === 'money' || r.kind === 'punishment') || !r.actor_profile ? (
                        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#EFEBE4', borderWidth: 1, borderColor: color.hairline, alignItems: 'center', justifyContent: 'center' }}>
                          <T weight="medium" size={15} tone={color.grey}>$</T>
                        </View>
                      ) : (
                        <Avatar name={r.actor_profile.display_name} tone={r.actor_profile.tone} size={38} />
                      )}
                      <View style={{ flex: 1, gap: 6 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
                          <T style={{ flex: 1, lineHeight: 20 }}>
                            {r.kind === 'money' || r.kind === 'punishment' ? null : <T weight="semibold">{who} </T>}
                            <T tone={color.grey}>{r.kind === 'money' || r.kind === 'punishment' ? r.body.charAt(0).toUpperCase() + r.body.slice(1) : r.body}</T>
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
