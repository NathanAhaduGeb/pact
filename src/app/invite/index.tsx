import { useEffect, useState } from 'react';
import { Pressable, Share, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { ShareIcon } from '@/components/icons';
import { Button, Card, ErrorText, Screen, T } from '@/components/ui';
import { inviteLink } from '@/lib/invite';
import { friendlyError, supabase } from '@/lib/supabase';
import { color } from '@/lib/theme';

// "Who will hold you to it?" — shares a one-time invite link.
export default function Invite() {
  const router = useRouter();
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      // Reuse an unanswered link rather than making a new one each visit.
      const { data: existing } = await supabase
        .from('invites')
        .select('code')
        .is('accepted_by', null)
        .order('created_at', { ascending: false })
        .limit(1);
      if (existing?.[0]?.code) {
        setCode(existing[0].code as string);
        return;
      }
      const { data, error: err } = await supabase.rpc('create_invite');
      if (err) setError(friendlyError(err));
      else setCode(data as string);
    })();
  }, []);

  const link = code ? inviteLink(code) : '';

  const share = () => {
    if (!link) return;
    Share.share({ message: `Hold me to it on pact: ${link}` });
  };

  const copy = async () => {
    if (!link) return;
    await Clipboard.setStringAsync(link);
    setCopied(true);
  };

  const done = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ paddingTop: 8, flexDirection: 'row', justifyContent: 'flex-end' }}>
        <Pressable onPress={done} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
          <T weight="medium" size={16} tone={color.grey}>{router.canGoBack() ? 'Done' : 'Skip'}</T>
        </Pressable>
      </View>
      <View style={{ paddingTop: 20, paddingHorizontal: 4, gap: 8 }}>
        <T weight="semibold" size={28} style={{ letterSpacing: -0.6 }}>Who will hold you to it?</T>
        <T tone={color.grey} style={{ lineHeight: 22 }}>Start with one person. They see the commitments you choose to share, and you see theirs.</T>
      </View>
      <Card style={{ marginTop: 20, padding: 16, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T size={13} tone={color.grey}>Your invite link</T>
            <T weight="medium" numberOfLines={1}>{link || 'Making your link…'}</T>
          </View>
          <Pressable onPress={copy} disabled={!link} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
            <T weight="semibold" tone={color.grey}>{copied ? 'Copied' : 'Copy'}</T>
          </Pressable>
        </View>
        <Button label="Share invite" icon={<ShareIcon />} disabled={!link} onPress={share} />
      </Card>
      <View style={{ marginTop: 10 }}><ErrorText>{error}</ErrorText></View>
      <View style={{ flex: 1 }} />
      <T size={13} tone={color.grey} style={{ textAlign: 'center', lineHeight: 19, paddingBottom: 12 }}>
        Each link works once. Nobody can see your commitments unless you decide to share with them.
      </T>
    </Screen>
  );
}
