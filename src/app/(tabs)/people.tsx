import { Alert, Pressable, ScrollView, Share, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { PlusIcon } from '@/components/icons';
import { Avatar, Card, ErrorText, Label, Loading, Screen, T, TierWord } from '@/components/ui';
import { api, type PartnerSummary } from '@/lib/api';
import { dayLabel } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { color } from '@/lib/theme';
import { must, useLoad } from '@/lib/useLoad';

interface Invite { code: string; created_at: string }

export default function People() {
  const router = useRouter();
  const me = useUserId();
  const { data, error, reload } = useLoad<{ partners: PartnerSummary[]; invites: Invite[] }>(async () => {
    const [partners, invites] = await Promise.all([
      api.partners(),
      must<Invite[]>(supabase.from('invites').select('code, created_at').eq('inviter', me).is('accepted_by', null).order('created_at', { ascending: false })),
    ]);
    return { partners, invites };
  }, [me]);

  const share = (code: string) =>
    Share.share({ message: `Hold me to it on ledger: ${Linking.createURL(`/invite/${code}`)}` });

  const cancel = (code: string) =>
    Alert.alert('Cancel this invite?', 'The link will stop working.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Cancel invite', style: 'destructive', onPress: async () => { await supabase.from('invites').delete().eq('code', code); reload(); } },
    ]);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
        <View style={{ paddingTop: 18, paddingHorizontal: 16, paddingBottom: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <T weight="semibold" size={36} style={{ letterSpacing: -0.8, lineHeight: 42 }}>People</T>
          <Pressable accessibilityLabel="Add a partner" onPress={() => router.push('/invite')} style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center' }}>
            <PlusIcon size={17} />
          </Pressable>
        </View>

        {!data ? (error ? <View style={{ padding: 20 }}><ErrorText>{error}</ErrorText></View> : <View style={{ height: 200 }}><Loading /></View>) : (
          <View style={{ paddingHorizontal: 16, gap: 10 }}>
            <Label style={{ fontSize: 15 }}>Partners</Label>
            {data.partners.length === 0 ? (
              <Card style={{ padding: 18, gap: 4 }}>
                <T weight="semibold">No partners yet</T>
                <T tone={color.grey} style={{ lineHeight: 21 }}>Invite someone you trust to hold you to it. You'll see each other's shared commitments.</T>
              </Card>
            ) : data.partners.map((p) => {
              const state = p.live ? 'live' : p.today_open === 0 && p.today_kept > 0 ? 'done' : 'idle';
              const line = p.live ? `Working on “${p.live}” now`
                : state === 'done' ? `Done for today · ${p.today_kept} kept`
                : p.sees ? `Sees your ${p.sees}`
                : p.stats.streak > 1 ? `${p.stats.streak}-day streak` : 'Nothing open';
              return (
                <Pressable key={p.id} onPress={() => router.push({ pathname: '/partner/[id]', params: { id: p.id } })}>
                  <Card style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <Avatar name={p.display_name} tone={p.tone} size={44} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <T weight="semibold" size={16}>{p.display_name}</T>
                        <TierWord tier={p.stats.tier} size={12} />
                      </View>
                      <T size={13} tone={color.grey} numberOfLines={1}>{line}</T>
                    </View>
                    <View
                      accessibilityLabel={state === 'live' ? 'Working on a commitment now' : state === 'done' ? 'Done for today' : 'Nothing open'}
                      style={{
                        width: 10, height: 10, borderRadius: 5,
                        backgroundColor: state === 'live' ? color.accent : state === 'done' ? color.ring : 'transparent',
                        borderWidth: state === 'idle' ? 1.5 : 0, borderColor: color.ring,
                        ...(state === 'live' ? { shadowColor: color.accent, shadowOpacity: 0.35, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } } : null),
                      }}
                    />
                  </Card>
                </Pressable>
              );
            })}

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

function sentLabel(iso: string): string {
  const l = dayLabel(iso);
  return l === 'Today' || l === 'Yesterday' ? l.toLowerCase() : l;
}
