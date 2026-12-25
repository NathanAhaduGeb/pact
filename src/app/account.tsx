import { MONEY_ON, PRIVACY_URL, TERMS_URL } from '@/lib/flags';
import { useState, type ReactNode } from 'react';
import { Alert, Linking, Pressable, ScrollView, Switch, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { useStripe } from '@stripe/stripe-react-native';
import { BackIcon, ChevronIcon } from '@/components/icons';
import { Sheet } from '@/components/Sheet';
import { Button, ErrorText, Screen, T } from '@/components/ui';
import { api, type NotifyPrefs } from '@/lib/api';
import { firstName, initials, upTo } from '@/lib/format';
import { addCard } from '@/lib/payments';
import { enablePush, pushPermissionState, type PushState } from '@/lib/push';
import { useSession } from '@/lib/session';
import { callFunction, friendlyError, supabase } from '@/lib/supabase';
import { color, font } from '@/lib/theme';
import { useLoad } from '@/lib/useLoad';

// Settings, laid out like a music app's settings: you at the top, then plain sections with bold
// headings and simple rows (no cards), and Sign out at the end.
export default function Account() {
  const router = useRouter();
  const stripe = useStripe();
  const { session, profile, refreshProfile, signOut } = useSession();
  const [name, setName] = useState(profile?.display_name ?? '');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Which action failed, so its message shows by that section instead of at the bottom.
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const errorFor = (key: string) => (error?.key === key ? error.text : null);
  const { data: phonePush, reload: reloadPush } = useLoad<PushState>(() => pushPermissionState(), []);
  const pushOn = !!profile?.push_enabled && phonePush === 'on';
  const { data: card, reload: reloadCard } = useLoad<{ label: string } | null>(async () => {
    if (!profile?.has_payment_method) return null;
    if (!MONEY_ON) return null;
    const res = await callFunction<{ card: { label: string } | null }>('payments', { action: 'card' });
    return res.card;
  }, [profile?.has_payment_method]);
  // Settings that may not exist on an older database: shown when they load, left out when they don't.
  const me = session?.user.id ?? '';
  const { data: notify, setData: setNotify } = useLoad<NotifyPrefs | null>(() => api.notifyPrefs(me).catch(() => null), [me]);
  const { data: pots, reload: reloadPots } = useLoad(() => (MONEY_ON ? api.myPots(me).catch(() => []) : Promise.resolve([])), [me]);
  const { data: blocked, reload: reloadBlocked } = useLoad(() => api.blocked().catch(() => []), [me]);
  const version = Constants.expoConfig?.version;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError({ key, text: e instanceof Error ? e.message : 'That didn’t go through.' });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const openName = () => {
    setName(profile?.display_name ?? '');
    setError(null);
    setEditing(true);
  };

  const saveName = async () => {
    const ok = await run('name', async () => {
      const clean = name.trim().replace(/\s+/g, ' ');
      if (clean.length < 2) throw new Error('Enter your name.');
      const { error: err } = await supabase.from('profiles').update({ display_name: clean.slice(0, 40) }).eq('id', session?.user.id ?? '');
      if (err) throw new Error(friendlyError(err));
      await refreshProfile();
    });
    if (ok) setEditing(false);
  };

  const changeCard = () =>
    run('card', async () => {
      if (await addCard(stripe)) {
        await refreshProfile();
        await reloadCard();
      }
    });

  const togglePush = (on: boolean) =>
    run('push', async () => {
      const { error: err } = await supabase.from('profiles').update({ push_enabled: on }).eq('id', session?.user.id ?? '');
      if (err) throw new Error(friendlyError(err));
      if (on) {
        const state = await enablePush(true);
        if (state === 'blocked') {
          Alert.alert('Notifications are off for pact', 'Turn them on in Settings to get reminders and check-ins.', [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() },
          ]);
        } else if (state === 'unavailable') {
          throw new Error('Notifications need the installed app on a phone.');
        }
      }
      await refreshProfile();
      await reloadPush();
    });

  // One kind of notification on or off. Shown on at once; put back if saving fails.
  const toggleKind = (kind: keyof NotifyPrefs, on: boolean) => {
    const before = notify ?? {};
    const next = { ...before, [kind]: on };
    setNotify(next);
    run('push', async () => {
      const { error: err } = await supabase.from('profiles').update({ notify: next }).eq('id', me);
      if (err) {
        setNotify(before);
        throw new Error(friendlyError(err));
      }
    });
  };

  const leavePot = (id: string, title: string, owner: string) =>
    Alert.alert(`Leave the pot on “${title}”?`, `If it’s on now or starts within 4 hours, that one still counts. After that you’re out, and ${owner} carries on with nothing on it.`, [
      { text: 'Stay in', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: () =>
          run('card', async () => {
            await callFunction('stakes', { action: 'leave', commitment_id: id });
            await reloadPots();
          }),
      },
    ]);

  const unblock = (id: string) =>
    run('blocked', async () => {
      const { error: err } = await supabase.from('blocks').delete().eq('blocked', id);
      if (err) throw new Error(friendlyError(err));
      await reloadBlocked();
    });

  const open = (url: string) => {
    if (url) WebBrowser.openBrowserAsync(url);
  };

  const deleteAccount = () =>
    Alert.alert('Delete your account?', 'Your commitments, friends and history are removed for good. Any open holds on your card are released.', [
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
      {/* Back on the left, the title in the middle. */}
      <View style={{ height: 48, justifyContent: 'center', alignItems: 'center' }}>
        <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={{ position: 'absolute', left: 8, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <BackIcon />
        </Pressable>
        <T weight="semibold" size={17}>Settings</T>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 40 }}>
        {/* You, at the top. */}
        <Pressable onPress={openName} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8, opacity: pressed ? 0.6 : 1 })}>
          <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: color.solid, alignItems: 'center', justifyContent: 'center' }}>
            <T weight="semibold" size={21} tone="#FFFFFF">{initials(profile?.display_name ?? '')}</T>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <T weight="semibold" size={20} numberOfLines={1}>{profile?.display_name ?? ''}</T>
            <T size={13} tone={color.grey}>Edit name</T>
          </View>
          <ChevronIcon />
        </Pressable>

        <Section title="Account">
          <SettingRow title="Email" sub={session?.user.email ?? ''} />
        </Section>

        {MONEY_ON ? (
          <Section title="Money">
            <SettingRow
              title="Paying for holds"
              sub={card ? card.label : profile?.has_payment_method ? 'Saved' : 'Not added yet'}
              right={<T weight="semibold" size={14} tone={color.grey}>{busy === 'card' ? '…' : profile?.has_payment_method ? 'Change' : 'Add'}</T>}
              onPress={changeCard}
            />
            {(pots ?? []).map((p) => {
              const owner = firstName(p.from?.display_name ?? 'your friend');
              return (
                <SettingRow
                  key={p.id}
                  title={`${owner}’s pot: ${p.title}`}
                  sub={`You put in ${upTo(p.stake_cents, p.repeat_days.length)}`}
                  right={<RowAction label="Leave" onPress={() => leavePot(p.id, p.title, owner)} />}
                />
              );
            })}
            <ErrorText>{errorFor('card')}</ErrorText>
            <T size={12} tone={color.soft} style={{ lineHeight: 18, paddingTop: 4 }}>
              Your card is only charged when you miss a commitment with money on it, and pact keeps that stake. It’s how pact gets paid. Holds are released when you keep a commitment. If a miss was marked by mistake, the person who confirms can correct it within 24 hours and you get it all back.
            </T>
          </Section>
        ) : null}

        <Section title="Notifications">
          <SettingRow
            title="Push notifications"
            sub={phonePush === 'blocked' && profile?.push_enabled ? 'Off in Settings' : 'Reminders, check-ins and messages'}
            right={
              <Switch
                value={pushOn}
                disabled={busy === 'push'}
                onValueChange={(on) => { togglePush(on); }}
                trackColor={{ true: color.solid, false: color.track }}
                ios_backgroundColor={color.track}
              />
            }
          />
          {/* The kinds, once push is on. Money, confirmations and invites always come through. */}
          {pushOn && notify ? (
            <>
              <KindRow title="Reminders" sub="When something starts, and when it’s time to check in" on={notify.reminders !== false} onChange={(v) => toggleKind('reminders', v)} />
              <KindRow title="Messages" sub="From friends and circles" on={notify.messages !== false} onChange={(v) => toggleKind('messages', v)} />
              <KindRow title="Friends’ activity" sub="When friends keep, miss or move things" on={notify.activity !== false} onChange={(v) => toggleKind('activity', v)} />
              <T size={12} tone={color.soft} style={{ lineHeight: 18, paddingTop: 4 }}>Money, confirmations and invites always come through.</T>
            </>
          ) : null}
          <ErrorText>{errorFor('push')}</ErrorText>
        </Section>

        {blocked?.length ? (
          <Section title="Blocked">
            {blocked.map((b) => <SettingRow key={b.id} title={b.display_name} right={<RowAction label="Unblock" onPress={() => unblock(b.id)} />} />)}
            <ErrorText>{errorFor('blocked')}</ErrorText>
          </Section>
        ) : null}

        <Section title="This phone">
          <SettingRow title="Time zone" sub={`${profile?.timezone ?? ''} · follows your phone`} />
        </Section>

        <Section title="About">
          {TERMS_URL ? <SettingRow title="Terms" onPress={() => open(TERMS_URL)} /> : null}
          {PRIVACY_URL ? <SettingRow title="Privacy policy" onPress={() => open(PRIVACY_URL)} /> : null}
          <SettingRow title="Version" right={<T tone={color.grey}>{version ?? '—'}</T>} />
        </Section>

        {/* Sign out as a centred outline pill; deleting the account stays quiet below it. */}
        <View style={{ alignItems: 'center', marginTop: 40, gap: 14 }}>
          <ErrorText style={{ alignSelf: 'stretch' }}>{errorFor('delete')}</ErrorText>
          <Pressable
            accessibilityRole="button"
            onPress={signOut}
            style={({ pressed }) => ({ height: 46, paddingHorizontal: 30, borderRadius: 23, borderWidth: 1, borderColor: color.outline, backgroundColor: color.card, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
          >
            <T weight="semibold">Sign out</T>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={deleteAccount} disabled={busy === 'delete'} hitSlop={8}>
            <T size={14} weight="medium" tone={color.danger}>{busy === 'delete' ? 'Deleting…' : 'Delete account'}</T>
          </Pressable>
        </View>
      </ScrollView>

      <Sheet open={editing} onClose={() => setEditing(false)} title="Your name">
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={40}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={saveName}
          style={{ height: 52, borderRadius: 14, backgroundColor: color.fill, paddingHorizontal: 16, ...font.semibold, fontSize: 17, color: color.ink }}
        />
        <ErrorText>{errorFor('name')}</ErrorText>
        <Button label="Save" height={50} busy={busy === 'name'} disabled={name.trim() === (profile?.display_name ?? '') || !name.trim()} onPress={saveName} />
      </Sheet>
    </Screen>
  );
}

function KindRow({ title, sub, on, onChange }: { title: string; sub: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <SettingRow
      title={title}
      sub={sub}
      right={<Switch value={on} onValueChange={onChange} trackColor={{ true: color.solid, false: color.track }} ios_backgroundColor={color.track} />}
    />
  );
}

function RowAction({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={14} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
      <T weight="semibold" size={14} tone={color.grey}>{label}</T>
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ marginTop: 32 }}>
      <T weight="semibold" size={18} style={{ marginBottom: 4 }}>{title}</T>
      {children}
    </View>
  );
}

// A plain row: title, grey line under it, and on the right a control, or a chevron when it opens something.
function SettingRow({ title, sub, right, onPress }: { title: string; sub?: string; right?: ReactNode; onPress?: () => void }) {
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <T size={16}>{title}</T>
        {sub ? <T size={13} tone={color.grey} numberOfLines={1}>{sub}</T> : null}
      </View>
      {right}
      {onPress ? <ChevronIcon /> : null}
    </>
  );
  const style = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, minHeight: 56, paddingVertical: 10 };
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [style, { opacity: pressed ? 0.6 : 1 }]}>{body}</Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}
