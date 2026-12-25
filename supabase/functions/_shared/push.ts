// Push notifications through Expo's push service.
// Tokens live in push_tokens; people can turn push off in Settings (profiles.push_enabled), or just
// one kind of it (profiles.notify: reminders, messages, activity).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export interface PushMessage {
  userId: string;
  title?: string;
  body: string;
  url: string; // where the app opens when the notification is tapped
  // Which Settings switch can silence it. None: always sent (money, confirmations, invites...).
  kind?: 'reminders' | 'messages' | 'activity';
}

interface Ticket {
  status: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
}

export async function sendPush(admin: SupabaseClient, messages: PushMessage[]) {
  if (messages.length === 0) return;
  const userIds = [...new Set(messages.map((m) => m.userId))];
  const { data: rows } = await admin
    .from('push_tokens')
    .select('token, user_id, profiles!inner(push_enabled, notify)')
    .in('user_id', userIds)
    .eq('profiles.push_enabled', true);
  const tokens = new Map<string, string[]>();
  const muted = new Map<string, Record<string, boolean>>();
  for (const r of (rows ?? []) as { token: string; user_id: string; profiles: { notify?: Record<string, boolean> | null } | null }[]) {
    tokens.set(r.user_id, [...(tokens.get(r.user_id) ?? []), r.token]);
    muted.set(r.user_id, r.profiles?.notify ?? {});
  }

  const out: { to: string; title?: string; body: string; data: { url: string }; sound: 'default' }[] = [];
  for (const m of messages) {
    if (m.kind && muted.get(m.userId)?.[m.kind] === false) continue;
    for (const to of tokens.get(m.userId) ?? []) {
      out.push({ to, title: m.title, body: m.body, data: { url: m.url }, sound: 'default' });
    }
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  // Expo takes up to 100 messages per request.
  for (let i = 0; i < out.length; i += 100) {
    const batch = out.slice(i, i + 100);
    try {
      const res = await fetch(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(batch) });
      const payload = (await res.json()) as { data?: Ticket[] };
      // A phone that uninstalled the app or turned notifications off: forget its token.
      const dead = (payload.data ?? [])
        .map((t, j) => (t.status === 'error' && t.details?.error === 'DeviceNotRegistered' ? batch[j].to : null))
        .filter((t): t is string => !!t);
      if (dead.length) await admin.from('push_tokens').delete().in('token', dead);
    } catch (e) {
      console.error('push failed', e);
    }
  }
}

type ActivityRow = {
  id: string;
  recipient: string;
  actor: string | null;
  kind: string;
  occurrence_id: string | null;
  commitment_id: string | null;
  circle_id: string | null;
  title: string | null;
  body: string;
  note: string | null;
};

// The notification for one activity row: "Sam" / "kept “Gym”".
export async function pushActivity(admin: SupabaseClient, activityId: string) {
  const { data } = await admin.from('activity').select('*').eq('id', activityId).maybeSingle();
  const a = data as ActivityRow | null;
  if (!a || a.kind === 'new') return;

  let who = 'pact';
  const fromSystem = a.kind === 'money' || a.kind === 'duel' || (a.kind === 'badge' && a.actor === a.recipient);
  if (a.actor && !fromSystem) {
    const { data: p } = await admin.from('profiles').select('display_name').eq('id', a.actor).maybeSingle();
    who = (p?.display_name ?? '').trim().split(/\s+/)[0] || 'Someone';
  }
  const sentence = fromSystem ? a.body.charAt(0).toUpperCase() + a.body.slice(1) : a.body;
  const body = a.note ? `${sentence}: “${a.note}”` : sentence;

  await sendPush(admin, [{ userId: a.recipient, title: who, body, url: linkFor(a), kind: kindFor(a) }]);
}

// Messages and what friends did can be muted in Settings; anything that needs an answer can't.
function kindFor(a: ActivityRow): PushMessage['kind'] {
  if (a.kind === 'msg') return 'messages';
  if (['kept', 'missed', 'moved', 'circle', 'edited'].includes(a.kind)) return 'activity';
  if (a.kind === 'badge' && a.actor !== a.recipient) return 'activity';
  return undefined;
}

function linkFor(a: ActivityRow): string {
  if (a.kind === 'confirm_request' && a.occurrence_id && a.actor) return `/confirm/${a.occurrence_id}?user=${a.actor}`;
  if (a.kind === 'stake_invite' && a.commitment_id) return `/stake/${a.commitment_id}`;
  if (a.kind === 'edit_request' && a.commitment_id) return `/review/${a.commitment_id}`;
  if (a.kind === 'circle' && a.circle_id) return `/circle/${a.circle_id}`;
  if (a.kind === 'msg' && a.circle_id) return `/chat/${a.circle_id}?circle=1`;
  if (a.kind === 'msg' && a.actor) return `/chat/${a.actor}`;
  if (a.kind === 'badge') return a.actor === a.recipient ? '/badge' : a.actor ? `/partner/${a.actor}` : '/activity';
  if (a.occurrence_id) return `/commitment/${a.occurrence_id}`;
  if (a.actor) return `/partner/${a.actor}`;
  return '/activity';
}

// Cron: "starts in 10 minutes" and "time's up, check in".
export async function sendReminders(admin: SupabaseClient) {
  const { data, error } = await admin.rpc('due_reminders');
  if (error) throw error;
  const rows = (data ?? []) as {
    user_id: string;
    occurrence_id: string;
    kind: 'start' | 'end';
    title: string;
    starts_at: string;
    ends_at: string;
    timezone: string;
  }[];
  await sendPush(admin, rows.map((r) => {
    const time = (iso: string) => {
      const at = new Date(iso);
      try {
        return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: r.timezone || 'UTC' });
      } catch {
        return `${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })} UTC`;
      }
    };
    return r.kind === 'start'
      ? { userId: r.user_id, title: r.title, body: `Starts at ${time(r.starts_at)}.`, url: `/commitment/${r.occurrence_id}`, kind: 'reminders' as const }
      : {
        kind: 'reminders' as const,
        userId: r.user_id,
        title: r.title,
        body: `Time’s up. Did you keep it? Check in by ${time(new Date(Date.parse(r.ends_at) + 3600_000).toISOString())}.`,
        url: `/commitment/${r.occurrence_id}`,
      };
  }));
}
