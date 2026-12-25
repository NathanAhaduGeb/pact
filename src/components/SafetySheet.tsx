import { useState } from 'react';
import { Alert, View } from 'react-native';
import { firstName } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { friendlyError, supabase } from '@/lib/supabase';
import { color } from '@/lib/theme';
import { Sheet } from './Sheet';
import { Button, Chip, ErrorText, T } from './ui';

const REASONS = ['Spam', 'Mean or bullying', 'Sexual or violent', 'Pretending to be someone', 'Something else'];

export interface SafetyTarget {
  id: string;
  name: string;
  friend: boolean;
  messageId?: string; // report this message rather than the person
}

// Report, remove or block someone. onGone runs once they're removed or blocked.
export function SafetySheet({ target, onClose, onGone }: { target: SafetyTarget | null; onClose: () => void; onGone: () => void }) {
  const me = useUserId();
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!target) return null;
  const name = firstName(target.name);

  const close = () => {
    setReporting(false);
    setReason(null);
    setError(null);
    onClose();
  };

  const run = async (key: string, call: PromiseLike<{ error: unknown }>, after: () => void) => {
    setBusy(key);
    setError(null);
    const { error: err } = await call;
    setBusy(null);
    if (err) {
      setError(friendlyError(err));
      return;
    }
    close();
    after();
  };

  const report = () =>
    run('report', supabase.rpc('report_user', { p_user: target.id, p_reason: reason, p_message: target.messageId ?? null }), () =>
      Alert.alert('Report sent', `Thanks. We’ll look at it, and ${name} isn’t told.`));

  const remove = () =>
    Alert.alert(`Remove ${name}?`, 'You stop seeing each other’s commitments, and anything you share money or a duel on carries on with nothing on it. What’s on now or starts within 4 hours still counts.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        // Whichever way round the friendship is stored.
        onPress: () => run('remove', supabase.from('partnerships').delete().in('user_a', [me, target.id]).in('user_b', [me, target.id]), onGone),
      },
    ]);

  const block = () =>
    Alert.alert(`Block ${name}?`, `${target.friend ? 'You stop being friends, and they' : 'They'} can’t message or invite you. In a circle someone else started you’re both still in it, but you won’t see their messages. They aren’t told they’re blocked.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Block', style: 'destructive', onPress: () => run('block', supabase.rpc('block_user', { p_user: target.id }), onGone) },
    ]);

  return (
    <Sheet open onClose={close} title={reporting ? 'What’s wrong?' : target.name}>
      {reporting ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {REASONS.map((r) => <Chip key={r} label={r} on={reason === r} onPress={() => setReason(r)} />)}
          </View>
          <T size={13} tone={color.grey} style={{ paddingHorizontal: 4, lineHeight: 19 }}>
            {target.messageId ? 'We get a copy of the message.' : `To report something ${name} wrote, hold that message instead.`}
          </T>
          <ErrorText>{error}</ErrorText>
          <Button label="Send report" height={50} busy={busy === 'report'} disabled={!reason} onPress={report} />
        </>
      ) : (
        <View style={{ gap: 10 }}>
          <Button label={target.messageId ? 'Report this message' : 'Report'} kind="secondary" height={50} disabled={!!busy} onPress={() => setReporting(true)} />
          {target.friend ? <Button label="Remove friend" kind="secondary" height={50} busy={busy === 'remove'} disabled={!!busy} onPress={remove} /> : null}
          <Button label="Block" kind="secondary" height={50} busy={busy === 'block'} disabled={!!busy} onPress={block} />
          <ErrorText>{error}</ErrorText>
        </View>
      )}
    </Sheet>
  );
}
