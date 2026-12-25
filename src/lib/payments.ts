import * as Linking from 'expo-linking';
import type { useStripe } from '@stripe/stripe-react-native';
import { callFunction } from './supabase';
import { color } from './theme';

type StripeApi = ReturnType<typeof useStripe>;

// Opens Stripe's sheet to save a way to pay for holds: Apple Pay and Link as buttons at the top,
// a credit or debit card form below. Returns false if the person backed out.
export async function addCard(stripe: StripeApi): Promise<boolean> {
  const { setupIntent } = await callFunction<{ setupIntent: string }>('payments', { action: 'setup-sheet' });
  const init = await stripe.initPaymentSheet({
    merchantDisplayName: 'pact',
    setupIntentClientSecret: setupIntent,
    returnURL: Linking.createURL('stripe-redirect'),
    // Shows when the phone has Apple Pay set up and the build has the merchant id (app.json).
    applePay: { merchantCountryCode: 'US' },
    // Light whatever the phone's setting, like the rest of the app. Inputs are the soft beige fill the
    // app's own sheets use, not white boxes on cream.
    style: 'alwaysLight',
    appearance: {
      colors: {
        primary: color.ink, // black, not the app's taupe, for anything to do with money details
        background: color.paper,
        componentBackground: color.track,
        componentBorder: color.track,
        componentDivider: color.hairline,
        componentText: color.ink,
        primaryText: color.ink,
        secondaryText: color.grey,
        placeholderText: color.muted,
        icon: color.grey,
        error: color.danger,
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
  // The SetupIntent id is the client secret's part before "_secret_".
  await callFunction('payments', { action: 'setup-confirm', setup_intent_id: setupIntent.split('_secret_')[0] });
  return true;
}
