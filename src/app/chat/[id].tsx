import { useState } from 'react';
import { FlatList, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { BackIcon, MissIcon, PhotoIcon, SendIcon } from '@/components/icons';
import { MessagePhoto } from '@/components/MessagePhoto';
import { SafetySheet, type SafetyTarget } from '@/components/SafetySheet';
import { Avatar, ErrorText, Loading, Screen, T } from '@/components/ui';
import { api, type Message, type ThreadTask } from '@/lib/api';
import { clock, dayLabel, firstName, isoDate } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { friendlyError, supabase } from '@/lib/supabase';
import { color, font, type Tone } from '@/lib/theme';
import { useLoad } from '@/lib/useLoad';
import { pickPhoto, removePhoto, uploadPhoto, type Photo } from '@/lib/photos';

// Messages aren't a full chat: replying to a task is free, anything else is 3 a day per thread
// (send_message enforces it; this only shows it).
const DAILY = 3;

// A friend's thread (/chat/<their id>) or a circle's (/chat/<circle id>?circle=1).
// ?task=<occurrence id> opens it ready to reply to that task.
export default function Chat() {
  const { id = '', circle, task } = useLocalSearchParams<{ id?: string; circle?: string; task?: string }>();
  const isCircle = circle === '1';
  const withId = isCircle ? null : id;
  const circleId = isCircle ? id : null;
  const router = useRouter();
  const me = useUserId();
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(task ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [viewing, setViewing] = useState<string | null>(null); // a photo open full screen
  const [safety, setSafety] = useState<SafetyTarget | null>(null); // a message being reported

  const { data, error: loadError, reload } = useLoad<{
    who: { name: string; sub: string; tone: Tone | null } | null;
    messages: Message[];
    tasks: ThreadTask[];
    friends: Set<string>;
  }>(async () => {
    const circlePeople = isCircle ? api.circle(id) : Promise.resolve(null);
    const [who, messages, tasks, friends] = await Promise.all([
      isCircle
        ? circlePeople.then((c) => (c ? { name: c.name, sub: `${c.members.length} ${c.members.length === 1 ? 'person' : 'people'}`, tone: null } : null))
        : api.partners().then((ps) => {
            const p = ps.find((x) => x.id === id);
            return p ? { name: p.display_name, sub: 'Friend', tone: p.tone } : null;
          }),
      api.messages(me, withId, circleId),
      api.threadTasks(withId, circleId),
      circlePeople.then((c) => new Set(c ? c.members.filter((m) => m.is_partner).map((m) => m.id) : [id])),
    ]);
    return { who, messages, tasks, friends };
  }, [id, isCircle, me]);

  const header = (title?: string, sub?: string, tone?: Tone | null) => (
    <View style={{ paddingHorizontal: 8, paddingTop: 4, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.hairline }}>
      <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <BackIcon />
      </Pressable>
      {title ? (
        <>
          {isCircle ? (
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: color.solid, alignItems: 'center', justifyContent: 'center' }}>
              <T weight="semibold" size={14} tone={color.paper}>{title.charAt(0).toUpperCase()}</T>
            </View>
          ) : <Avatar name={title} tone={tone ?? undefined} size={36} />}
          <View style={{ flex: 1, gap: 1, marginLeft: 4 }}>
            <T weight="semibold" size={16} numberOfLines={1}>{title}</T>
            <T size={12} tone={color.grey}>{sub}</T>
          </View>
        </>
      ) : null}
    </View>
  );

  if (!data) {
    return (
      <Screen>
        {header()}
        {loadError ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 36, gap: 6 }}>
            <T weight="semibold" size={17}>Messages didn’t load</T>
            <T tone={color.grey} style={{ textAlign: 'center', lineHeight: 21 }}>Check your connection and give it another go.</T>
            <Pressable onPress={reload} style={({ pressed }) => ({ marginTop: 10, minHeight: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: color.fill, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
              <T weight="semibold" size={14}>Try again</T>
            </Pressable>
          </View>
        ) : <Loading />}
      </Screen>
    );
  }
  if (!data.who) {
    return (
      <Screen>
        {header()}
        <T tone={color.grey} style={{ padding: 20 }}>
          {isCircle ? 'You’re not in this circle any more.' : 'You can only message your friends.'}
        </T>
      </Screen>
    );
  }

  const { who, messages, tasks, friends } = data;
  const target = tasks.find((t) => t.occurrence_id === replyTo) ?? null;
  const today = isoDate(new Date());
  const used = messages.filter((m) => m.sender === me && !m.task_title && isoDate(new Date(m.created_at)) === today).length;
  const left = Math.max(0, DAILY - used);
  const canSend = (!!text.trim() || !!photo) && (!!target || left > 0) && !busy;
  const name = isCircle ? who.name : firstName(who.name);

  const attach = async () => {
    setError(null);
    try {
      const picked = await pickPhoto();
      if (picked) setPhoto(picked);
    } catch (e) {
      setError(friendlyError(e, 'Couldn’t open that photo. Try another one.'));
    }
  };

  const send = async () => {
    if (!canSend) return;
    setBusy(true);
    setError(null);
    let path: string | null = null;
    if (photo) {
      try {
        path = await uploadPhoto(me, photo);
      } catch (e) {
        setBusy(false);
        setError(friendlyError(e, 'That photo didn’t upload. Check your connection and try again.'));
        return;
      }
    }
    const { error: err } = await supabase.rpc('send_message', {
      p_with: withId,
      p_circle: circleId,
      p_body: text.trim(),
      p_occurrence: target?.occurrence_id ?? null,
      p_image: path,
    });
    setBusy(false);
    if (err) {
      if (path) removePhoto(path).catch(() => undefined);
      setError(friendlyError(err));
      return;
    }
    setText('');
    setPhoto(null);
    setReplyTo(null);
    reload();
  };

  const taskLabel = (t: ThreadTask) =>
    t.owner === me ? `Your ${t.title}` : isCircle ? `${firstName(t.owner_name)}: ${t.title}` : t.title;

  const hint = target
    ? `Replying about “${target.title}”. Replies don’t count toward your ${DAILY}.`
    : left > 0
      ? `${left} of ${DAILY} messages left today. Replies to tasks are free.`
      : 'No messages left today. Pick a task above to reply to it.';

  return (
    <Screen edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        {header(who.name, who.sub, who.tone)}

        {messages.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 36, gap: 6 }}>
            <T weight="semibold" size={17} style={{ textAlign: 'center' }}>No messages yet</T>
            <T tone={color.grey} style={{ textAlign: 'center', lineHeight: 21 }}>
              {isCircle ? `Reply to something shared with ${who.name}` : `Reply to one of ${name}’s tasks`}, or send up to {DAILY} messages a day.
            </T>
          </View>
        ) : (
          // Inverted: newest at the bottom, and the list opens there.
          <FlatList
            inverted
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12 }}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            renderItem={({ item, index }) => (
              <Bubble m={item} newer={messages[index - 1]} older={messages[index + 1]} mine={item.sender === me} showName={isCircle} onOpenPhoto={setViewing} onHold={() => setSafety({ id: item.sender, name: item.from?.display_name ?? 'this person', friend: friends.has(item.sender), messageId: item.id })} />
            )}
          />
        )}

        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.hairline, paddingTop: 10, gap: 8 }}>
          {tasks.length > 0 ? (
            <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 6, alignItems: 'center' }}>
              <T size={12} weight="medium" tone={color.muted} style={{ marginRight: 2 }}>Reply to</T>
              {tasks.map((t) => (
                <TaskPill
                  key={t.occurrence_id}
                  label={taskLabel(t)}
                  on={replyTo === t.occurrence_id}
                  onPress={() => setReplyTo(replyTo === t.occurrence_id ? null : t.occurrence_id)}
                />
              ))}
            </ScrollView>
          ) : null}
          <ErrorText style={{ marginHorizontal: 16 }}>{error}</ErrorText>
          {photo ? (
            // The photo going with the next message, with a button to take it off.
            <View style={{ marginHorizontal: 16, alignSelf: 'flex-start' }}>
              <Image source={{ uri: photo.uri }} style={{ width: 72, height: 72, borderRadius: 14, backgroundColor: color.track }} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Remove the photo"
                onPress={() => setPhoto(null)}
                hitSlop={8}
                style={{ position: 'absolute', top: -7, right: -7, width: 22, height: 22, borderRadius: 11, backgroundColor: color.solid, borderWidth: 2, borderColor: color.paper, alignItems: 'center', justifyContent: 'center' }}
              >
                <MissIcon size={12} tint={color.paper} />
              </Pressable>
            </View>
          ) : null}
          <View
            style={{
              marginHorizontal: 16, flexDirection: 'row', alignItems: 'flex-end', minHeight: 44, borderRadius: 22,
              backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={photo ? 'Change the photo' : 'Add a photo'}
              onPress={attach}
              hitSlop={6}
              style={({ pressed }) => ({ width: 34, height: 34, margin: 4, marginRight: 0, borderRadius: 17, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}
            >
              <PhotoIcon />
            </Pressable>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={photo ? 'Add a caption' : target ? `Reply about ${target.title}` : `Message ${name}`}
              placeholderTextColor={color.muted}
              maxLength={280}
              multiline
              style={{
                flex: 1, maxHeight: 120, paddingLeft: 6, paddingRight: 8, paddingTop: 11, paddingBottom: 11,
                ...font.regular, fontSize: 15, lineHeight: 20, color: color.messageInk,
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send"
              accessibilityState={{ disabled: !canSend, busy }}
              disabled={!canSend}
              onPress={send}
              hitSlop={6}
              style={({ pressed }) => ({
                width: 32, height: 32, margin: 5, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
                backgroundColor: canSend ? color.solid : color.track,
                transform: [{ scale: pressed ? 0.92 : 1 }],
              })}
            >
              <SendIcon tint={canSend ? color.paper : color.muted} />
            </Pressable>
          </View>
          <T size={12} tone={color.grey} style={{ paddingHorizontal: 20, paddingBottom: 6 }}>{hint}</T>
        </View>
      </KeyboardAvoidingView>

      <SafetySheet target={safety} onClose={() => setSafety(null)} onGone={reload} />

      {/* A photo full screen; a tap anywhere closes it. */}
      <Modal visible={!!viewing} transparent animationType="fade" onRequestClose={() => setViewing(null)}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close the photo" onPress={() => setViewing(null)} style={{ flex: 1, backgroundColor: '#000000', justifyContent: 'center' }}>
          {viewing ? <Image source={{ uri: viewing }} resizeMode="contain" style={{ width: '100%', height: '100%' }} /> : null}
        </Pressable>
      </Modal>
    </Screen>
  );
}

// A task you can reply to: a small quiet pill. Picked, it gets a light taupe wash and a fine edge.
function TaskPill({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({
        height: 28, paddingHorizontal: 11, borderRadius: 14, justifyContent: 'center',
        backgroundColor: on ? color.track : color.fill,
        borderWidth: 1, borderColor: on ? color.ring : 'transparent',
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <T size={13} weight="medium" tone={on ? color.messageInk : color.grey} numberOfLines={1}>{label}</T>
    </Pressable>
  );
}

// One message. A day heading when the day changes, the sender's name in a circle when the speaker
// changes, and the time under the last of a run.
function Bubble({ m, newer, older, mine, showName, onOpenPhoto, onHold }: {
  m: Message;
  newer?: Message;
  older?: Message;
  mine: boolean;
  showName: boolean;
  onOpenPhoto: (url: string) => void;
  onHold: () => void; // someone else's: report it
}) {
  const at = new Date(m.created_at);
  const day = isoDate(at);
  const newDay = !older || isoDate(new Date(older.created_at)) !== day;
  const runStart = newDay || older?.sender !== m.sender;
  const runEnd = !newer || newer.sender !== m.sender || Date.parse(newer.created_at) - at.getTime() > 10 * 60000 || isoDate(new Date(newer.created_at)) !== day;
  return (
    <View style={{ marginTop: runStart ? 10 : 3 }}>
      {newDay ? <T size={12} weight="medium" tone={color.muted} style={{ textAlign: 'center', marginBottom: 10 }}>{dayLabel(m.created_at)}</T> : null}
      {showName && !mine && runStart ? (
        <T size={12} weight="medium" tone={color.grey} style={{ marginLeft: 12, marginBottom: 3 }}>{firstName(m.from?.display_name ?? 'Someone')}</T>
      ) : null}
      {m.image_path && !m.body && !m.task_title ? (
        // Just a photo: no bubble around it.
        <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start' }}>
          <MessagePhoto m={m} width={220} radius={18} onOpen={onOpenPhoto} onHold={mine ? undefined : onHold} />
        </View>
      ) : (
        <Pressable
          disabled={mine}
          onLongPress={onHold}
          accessible={!mine && !m.image_path} // with a photo in it, the photo has to stay reachable on its own
          accessibilityHint={mine ? undefined : 'Hold to report'}
          style={{
            alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '80%', gap: 4,
            paddingVertical: 9, paddingHorizontal: 14, borderRadius: 18,
            // Mine on a light taupe wash, theirs on a white card, both with calm taupe text.
            backgroundColor: mine ? color.track : color.card,
            borderWidth: mine ? 0 : StyleSheet.hairlineWidth, borderColor: color.hairline,
          }}
        >
          {m.task_title ? (
            // The task it answers, as a quoted line.
            <View style={{ borderLeftWidth: 2, borderLeftColor: color.ring, paddingLeft: 7 }}>
              <T size={12} weight="medium" tone={color.grey} numberOfLines={1}>{m.task_title}</T>
            </View>
          ) : null}
          {m.image_path ? <View style={{ marginHorizontal: -8, marginTop: 1 }}><MessagePhoto m={m} width={212} radius={12} onOpen={onOpenPhoto} onHold={mine ? undefined : onHold} /></View> : null}
          {m.body ? <T tone={color.messageInk} style={{ lineHeight: 20 }}>{m.body}</T> : null}
        </Pressable>
      )}
      {runEnd ? (
        <T size={11} tone={color.muted} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', marginTop: 3, marginHorizontal: 6 }}>{clock(at)}</T>
      ) : null}
    </View>
  );
}
