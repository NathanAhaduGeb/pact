// Launch switches, read from .env.local at build time.
// Money features (My money, Shared pot, saved cards) stay hidden until EXPO_PUBLIC_MONEY=on.
export const MONEY_ON = process.env.EXPO_PUBLIC_MONEY === 'on';

// The App Review / demo account (see supabase/demo.sql). Its email can't receive a code, so the
// sign-in screen asks for its password instead. example.com is reserved: no mail ever reaches it.
export const DEMO_EMAIL = 'appreview@example.com';

// Public links to the Terms of Service and Privacy Policy.
export const TERMS_URL = process.env.EXPO_PUBLIC_TERMS_URL ?? '';
export const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL ?? '';
