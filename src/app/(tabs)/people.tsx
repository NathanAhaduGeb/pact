import { useState } from 'react';
import { Alert, Pressable, ScrollView, Share, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PlusIcon } from '@/components/icons';
import { Avatar, AvatarStack, Card, ErrorText, Label, Loading, Screen, T, TierWord } from '@/components/ui';
import { LiveDot } from '@/components/live';
import { api, type CircleSummary, type PartnerSummary } from '@/lib/api';
import { dayLabel } from '@/lib/format';
import { inviteLink } from '@/lib/invite';
import { useUserId } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { color, headingFont } from '@/lib/theme';
import { must, useLoad } from '@/lib/useLoad';

interface Invite { code: string; created_at: string }

export default function People() {
  const router = useRouter();
  const me = useUserId();
  const { data, error, reload } = useLoad<{ partners: PartnerSummary[]; circles: CircleSummary[]; invites: Invite[] }>(async () => {
    const [partners, circles, invites] = await Promise.all([
      api.partners(),
      api.circles(),
      must<Invite[]>(supabase.from('invites').select('code, created_at').eq('inviter', me).is('accepted_by', null).order('created_at', { ascending: false })),
    ]);
    return { partners, circles, invites };
  }, [me]);

  // Three friends at first (anyone on something right now first), the rest behind "Show all".
  const [allFriends, setAllFriends] = useState(false);
  const friends = data ? [...data.partners.filter((p) => p.live), ...data.partners.filter((p) => !p.live)] : [];
  const shownFriends = allFriends ? friends : friends.slice(0, 3);

  const share = (code: string) =>
    Share.share({ message: `Hold me to it on pact: ${inviteLink(code)}` });

  const cancel = (code: string) =>
    Alert.alert('Cancel this invite?', 'The link will stop working.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Cancel invite', style: 'destructive', onPress: async () => { await supabase.from('invites').delete().eq('code', code); reload(); } },
    ]);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
        <View style={{ paddingTop: 14, paddingLeft: 20, paddingRight: 16, paddingBottom: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <View style={{ gap: 2 }}>
            <T size={13} tone={color.grey}>{countLine(data)}</T>
            <T weight="semibold" size={34} style={{ ...headingFont, letterSpacing: -0.8, lineHeight: 38 }}>People</T>
          </View>
          <Pressable accessibilityLabel="Add a friend" onPress={() => router.push('/invite')} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: color.solid, alignItems: 'center', justifyContent: 'center' }}>
            <PlusIcon size={17} />
          </Pressable>
        </View>

        {!data ? (error ? <View style={{ paddingHorizontal: 16 }}><ErrorText onRetry={reload}>{error}</ErrorText></View> : <View style={{ height: 200 }}><Loading /></View>) : (
          <View style={{ paddingHorizontal: 16, gap: 10 }}>
            <Label>Friends</Label>
            {data.partners.length === 0 ? (
              <Card style={{ padding: 18, gap: 4 }}>
                <T weight="semibold">No friends yet</T>
                <T tone={color.grey} style={{ lineHeight: 21 }}>Invite someone you trust to hold you to it. You’ll see each other’s shared commitments.</T>
              </Card>
            ) : shownFriends.map((p) => {
              const line = p.live ? `Working on “${p.live}” now`
                : p.today_open === 0 && p.today_kept > 0 ? `Done for today · ${p.today_kept} kept`
                : p.sees ? `Sees your ${p.sees}`
                : p.stats.streak > 1 ? `${p.stats.streak}-day streak` : 'Nothing open';
              return (
                <Pressable key={p.id} onPress={() => router.push({ pathname: '/partner/[id]', params: { id: p.id } })}>
                  <Card style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <Avatar name={p.display_name} tone={p.tone} size={44} ring={p.live ? 'story' : 'none'} gapColor={color.card} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <T weight="semibold" size={16}>{p.display_name}</T>
                        <TierWord tier={p.stats.tier} size={12} />
                      </View>
                      <T size={13} tone={color.grey} numberOfLines={1}>{line}</T>
                    </View>
                  </Card>
                </Pressable>
              );
            })}
            {friends.length > 3 ? (
              <Pressable onPress={() => setAllFriends((v) => !v)} hitSlop={8} style={({ pressed }) => ({ alignSelf: 'center', minHeight: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: color.fill, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
                <T weight="semibold" size={14}>{allFriends ? 'Show less' : `Show all ${friends.length}`}</T>
              </Pressable>
            ) : null}

            {data.circles.length > 0 || data.partners.length > 0 ? (
              <View style={{ marginTop: 14, gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Label>Circles</Label>
                  {data.circles.length > 0 ? (
                    <Pressable onPress={() => router.push('/circle/new')} style={{ height: 32, paddingHorizontal: 14, borderRadius: 16, backgroundColor: color.fill, justifyContent: 'center' }}>
                      <T weight="semibold" size={13}>New circle</T>
                    </Pressable>
                  ) : null}
                </View>
                {data.circles.length === 0 ? (
                  <Pressable onPress={() => router.push('/circle/new')}>
                    <View style={{ padding: 16, borderRadius: 20, borderWidth: 1, borderColor: color.hairline, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ flex: 1, gap: 3 }}>
                        <T weight="semibold">Start a circle</T>
                        <T size={13} tone={color.grey} style={{ lineHeight: 19 }}>Group friends, like a study circle, and share with all of them at once.</T>
                      </View>
                      <View style={{ height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: color.fill, justifyContent: 'center' }}>
                        <T weight="semibold" size={14}>Start</T>
                      </View>
                    </View>
                  </Pressable>
                ) : data.circles.map((ci) => (
                  <Pressable key={ci.id} onPress={() => router.push({ pathname: '/circle/[id]', params: { id: ci.id } })}>
                    <Card style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <AvatarStack people={ci.members} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <T weight="semibold" size={16} numberOfLines={1}>{ci.name}</T>
                        <T size={13} tone={color.grey} numberOfLines={1}>{circleLine(ci)}</T>
                      </View>
                      {ci.live > 0 ? (
                        <LiveDot label="Someone is working on a commitment now" />
                      ) : null}
                    </Card>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {data.invites.length > 0 ? (
              <View style={{ marginTop: 14, gap: 10 }}>
                <Label>Waiting to accept</Label>
                {data.invites.map((inv) => (
                  <View key={inv.code} style={{ padding: 14, borderRadius: 20, borderWidth: 1, borderColor: color.hairline, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <T weight="semibold">Invite link</T>
                      <T size={13} tone={color.grey}>Sent {sentLabel(inv.created_at)}</T>
                    </View>
                    <Pressable onPress={() => share(inv.code)} style={{ height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: color.fill, justifyContent: 'center' }}>
                      <T weight="semibold" size={14}>Share</T>
                    </Pressable>
                    <Pressable onPress={() => cancel(inv.code)} style={{ height: 36, justifyContent: 'center', paddingHorizontal: 4 }}>
                      <T weight="medium" size={14} tone={color.grey}>Cancel</T>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

// "3 friends · 1 circle", above the title like the date on Today. A space keeps the height while loading.
function countLine(d: { partners: unknown[]; circles: unknown[] } | null): string {
  if (!d) return ' ';
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return [plural(d.partners.length, 'friend'), d.circles.length ? plural(d.circles.length, 'circle') : null].filter(Boolean).join(' · ');
}

function circleLine(ci: CircleSummary): string {
  const people = `${ci.members.length} ${ci.members.length === 1 ? 'person' : 'people'}`;
  if (ci.live > 0) return `${people} · ${ci.live} working now`;
  if (ci.shared > 0) return `${people} · ${ci.shared} shared`;
  return ci.mine ? `${people} · you started it` : people;
}

function sentLabel(iso: string): string {
  const l = dayLabel(iso);
  return l === 'Today' || l === 'Yesterday' ? l.toLowerCase() : l;
}
