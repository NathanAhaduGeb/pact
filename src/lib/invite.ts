import * as Linking from 'expo-linking';

const SITE = process.env.EXPO_PUBLIC_INVITE_URL;

// The link to send someone. With an invite site it opens the app, or a page that says where to get it
// (site/). Without one it's a pact:// link, which only works on a phone that already has the app.
export function inviteLink(code: string): string {
  return SITE ? `${SITE.replace(/\/+$/, '')}/i?c=${encodeURIComponent(code)}` : Linking.createURL(`/invite/${code}`);
}
