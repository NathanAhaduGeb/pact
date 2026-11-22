import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import type { useStripe } from '@stripe/stripe-react-native';
import { callFunction } from './supabase';
import { color } from './theme';

type StripeApi = ReturnType<typeof useStripe>;

// Opens Stripe's card sheet to save a card for holds. Returns false if the person backed out.
export async function addCard(stripe: StripeApi): Promise<boolean> {
  const { setupIntent } = await callFunction<{ setupIntent: string }>('payments', { action: 'setup-sheet' });
  const init = await stripe.initPaymentSheet({
    merchantDisplayName: 'ledger',
    setupIntentClientSecret: setupIntent,
    returnURL: Linking.createURL('stripe-redirect'),
    appearance: {
      colors: {
        primary: color.ink,
        background: color.paper,
        componentBackground: color.card,
        componentBorder: color.hairline,
        primaryText: color.ink,
        secondaryText: color.grey,
        placeholderText: color.muted,
      },
      shapes: { borderRadius: 14 },
      primaryButton: { shapes: { borderRadius: 27 } },
    },
  });
  if (init.error) throw new Error(init.error.message);
  const result = await stripe.presentPaymentSheet();
  if (result.error) {
    if (result.error.code === 'Canceled') return false;
    throw new Error(result.error.message);
  }
  await callFunction('payments', { action: 'setup-confirm' });
  return true;
}

// Stripe-hosted onboarding so duel winnings can be paid out to a bank account.
export async function setUpPayouts(): Promise<boolean> {
  const returnUrl = Linking.createURL('payouts-done');
  const { url } = await callFunction<{ url: string }>('payments', { action: 'connect-link', return_url: returnUrl });
  await WebBrowser.openAuthSessionAsync(url, returnUrl);
  const { payouts_enabled } = await callFunction<{ payouts_enabled: boolean }>('payments', { action: 'connect-refresh' });
  return payouts_enabled;
}
