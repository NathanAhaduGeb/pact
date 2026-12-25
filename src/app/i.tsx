import { Redirect, useLocalSearchParams } from 'expo-router';

// An invite link from the web (https://<invite site>/i?c=CODE; see src/lib/invite.ts).
export default function InviteLink() {
  const { c } = useLocalSearchParams<{ c?: string }>();
  return <Redirect href={c ? { pathname: '/invite/[code]', params: { code: c } } : '/'} />;
}
