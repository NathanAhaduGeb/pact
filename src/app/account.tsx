import { useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useStripe } from '@stripe/stripe-react-native';
import { BackIcon, ChevronIcon } from '@/components/icons';
import { Button, Card, ErrorText, Label, Row, Screen, T } from '@/components/ui';
import { initials } from '@/lib/format';
import { addCard, setUpPayouts } from '@/lib/payments';
import { useSession } from '@/lib/session';
import { callFunction, supabase } from '@/lib/supabase';
import { color, font } from '@/lib/theme';
import { useLoad } from '@/lib/useLoad';

export default function Account() {
  const router = useRouter();
  const stripe = useStripe();
  const { session, profile, refreshProfile, signOut } = useSession();
  const [name, setName] = useState(profile?.display_name ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: card, reload: reloadCard } = useLoad<{ brand: string; last4: string } | null>(async () => {
    if (!profile?.has_payment_method) return null;
    const res = await callFunction<{ card: { brand: string; last4: string } | null }>('payments', { action: 'card' });
    return res.card;
  }, [profile?.has_payment_method]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t go through.');
    } finally {
      setBusy(null);
    }
  };

  const saveName = () =>
    run('name', async () => {
      const clean = name.trim().replace(/\s+/g, ' ');
      if (clean.length < 2) throw new Error('Enter your name.');
      const { error: err } = await supabase.from('profiles').update({ display_name: clean.slice(0, 40) }).eq('id', session?.user.id ?? '');
      if (err) throw new Error(err.message);
      await refreshProfile();
    });

  const changeCard = () =>
    run('card', async () => {
      if (await addCard(stripe)) {
        await refreshProfile();
        await reloadCard();
      }
    });

  const payouts = () =>
    run('payouts', async () => {
      await setUpPayouts();
      await refreshProfile();
    });

  const deleteAccount = () =>
    Alert.alert('Delete your account?', 'Your commitments, partners and history are removed for good. Any open holds on your card are released.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          run('delete', async () => {
            await callFunction('delete-account', { confirm: true });
            await signOut();
          }),
      },
    ]);

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ paddingHorizontal: 8, paddingTop: 4 }}>
        <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <BackIcon />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 22 }}>
        <View style={{ alignItems: 'center', gap: 10, paddingTop: 4 }}>
          <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center' }}>
            <T weight="semibold" size={24} tone={color.paper}>{initials(profile?.display_name ?? '')}</T>
          </View>
          <T size={13} tone={color.grey}>{session?.user.email ?? ''}</T>
        </View>

        <View style={{ gap: 10 }}>
          <Label>Name</Label>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              value={name}
              onChangeText={setName}
              maxLength={40}
              style={{ flex: 1, height: 50, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 16, fontFamily: font.semibold, fontSize: 16, color: color.ink, borderWidth: 1, borderColor: color.hairline }}
            />
            <Button label="Save" kind="secondary" height={50} busy={busy === 'name'} disabled={name.trim() === (profile?.display_name ?? '')} onPress={saveName} />
          </View>
        </View>

        <View style={{ gap: 10 }}>
          <Label>Money</Label>
          <Card>
            <Row first onPress={changeCard}>
              <View style={{ gap: 2 }}>
                <T>Card for holds</T>
                <T size={13} tone={color.grey}>{card ? `${card.brand.toUpperCase()} ending ${card.last4}` : profile?.has_payment_method ? 'Saved' : 'Not added yet'}</T>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <T weight="semibold" tone={color.grey}>{busy === 'card' ? '…' : profile?.has_payment_method ? 'Change' : 'Add'}</T>
                <ChevronIcon />
              </View>
            </Row>
            <Row onPress={profile?.payouts_enabled ? undefined : payouts}>
              <View style={{ gap: 2, flex: 1 }}>
                <T>Payouts</T>
                <T size={13} tone={color.grey}>{profile?.payouts_enabled ? 'Duel winnings go to your bank' : 'Needed to receive duel winnings'}</T>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <T weight="semibold" tone={color.grey}>{busy === 'payouts' ? '…' : profile?.payouts_enabled ? 'On' : 'Set up'}</T>
                {profile?.payouts_enabled ? null : <ChevronIcon />}
              </View>
            </Row>
          </Card>
          <T size={12} tone={color.soft} style={{ paddingHorizontal: 4, lineHeight: 18 }}>
            ledger never keeps any of your money. Holds are released when you keep a commitment, and you can refund a charge within 24 hours if something was marked wrong.
          </T>
        </View>

        <View style={{ gap: 10 }}>
          <Label>This phone</Label>
          <Card>
            <Row first>
              <T>Time zone</T>
              <T tone={color.grey}>{profile?.timezone ?? ''}</T>
            </Row>
          </Card>
        </View>

        <ErrorText>{error}</ErrorText>

        <View style={{ gap: 6 }}>
          <Button label="Sign out" kind="secondary" height={50} onPress={signOut} />
          <Button label="Delete account" kind="quiet" height={44} busy={busy === 'delete'} onPress={deleteAccount} />
        </View>
      </ScrollView>
    </Screen>
  );
}
