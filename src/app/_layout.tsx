import { useEffect } from 'react';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as Linking from 'expo-linking';
import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { StripeProvider } from '@stripe/stripe-react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PENDING_INVITE_KEY, SessionProvider, useSession } from '@/lib/session';
import { color } from '@/lib/theme';

SplashScreen.preventAutoHideAsync();

const stripeKey = process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '';
const urlScheme = Constants.appOwnership === 'expo' ? Linking.createURL('/--/') : Linking.createURL('');

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold });
  if (!fontsLoaded) return null;
  return (
    <SafeAreaProvider>
      <StripeProvider publishableKey={stripeKey} urlScheme={urlScheme} merchantIdentifier="merchant.com.ldgr.app">
        <SessionProvider>
          <StatusBar style="dark" />
          <AppStack />
        </SessionProvider>
      </StripeProvider>
    </SafeAreaProvider>
  );
}

function AppStack() {
  const { loaded, session, profile } = useSession();
  const router = useRouter();
  const signedIn = !!session;
  const named = !!profile?.display_name?.trim();

  useEffect(() => {
    if (loaded) SplashScreen.hideAsync();
  }, [loaded]);

  // An invite link opened before signing in is picked up once they're in.
  useEffect(() => {
    if (!loaded || !signedIn || !named) return;
    const code = localStorage.getItem(PENDING_INVITE_KEY);
    if (code) {
      localStorage.removeItem(PENDING_INVITE_KEY);
      router.push({ pathname: '/invite/[code]', params: { code } });
    }
  }, [loaded, signedIn, named, router]);

  if (!loaded) return null;

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.paper } }}>
      <Stack.Protected guard={signedIn && named} redirectTo={signedIn ? '/name' : '/welcome'}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="commitment/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="commitment/[id]" />
        <Stack.Screen name="kept/[id]" options={{ gestureEnabled: false, animation: 'fade' }} />
        <Stack.Screen name="activity" />
        <Stack.Screen name="partner/[id]" />
        <Stack.Screen name="stake/[id]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="confirm/[id]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="invite/index" />
        <Stack.Screen name="account" />
      </Stack.Protected>

      <Stack.Protected guard={signedIn && !named} redirectTo="/">
        <Stack.Screen name="name" />
      </Stack.Protected>

      <Stack.Protected guard={!signedIn} redirectTo="/">
        <Stack.Screen name="welcome" />
        <Stack.Screen name="sign-in" />
      </Stack.Protected>

      <Stack.Screen name="invite/[code]" />
    </Stack>
  );
}
