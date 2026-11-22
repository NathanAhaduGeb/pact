import { Redirect } from 'expo-router';

// Return address for a browser hand-off (sign-in, Stripe). Nothing to show; go home.
export default function Return() {
  return <Redirect href="/" />;
}
