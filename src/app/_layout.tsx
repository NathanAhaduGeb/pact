import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as Linking from 'expo-linking';
import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { Raleway_600SemiBold } from '@expo-google-fonts/raleway/600SemiBold';
import { StripeProvider } from '@stripe/stripe-react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Button, Screen, T } from '@/components/ui';
import { usePush } from '@/lib/push';
import { PENDING_INVITE_KEY, SessionProvider, useSession } from '@/lib/session';
import { color } from '@/lib/theme';

SplashScreen.preventAutoHideAsync();

const stripeKey = process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '';
const urlScheme = Constants.appOwnership === 'expo' ? Linking.createURL('/--/') : Linking.createURL('');

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ Raleway_600SemiBold });
  // If the title font fails, carry on with the system font rather than sit on the splash screen forever.
  if (!fontsLoaded && !fontError) return null;
  return (
    <SafeAreaProvider>
      <StripeProvider publishableKey={stripeKey} urlScheme={urlScheme} merchantIdentifier="merchant.com.nathangeb.pact">
        <SessionProvider>
          <StatusBar style="dark" />
          <AppStack />
        </SessionProvider>
      </StripeProvider>
    </SafeAreaProvider>
  );
}

function AppStack() {
  const { loaded, failed, retry, session, profile } = useSession();
  const router = useRouter();
  const signedIn = !!session;
  const named = !!profile?.display_name?.trim();

  useEffect(() => {
    if (loaded || failed) SplashScreen.hideAsync();
  }, [loaded, failed]);

  usePush(loaded && signedIn && named);

  // An invite link opened before signing in is picked up once they're in.
  useEffect(() => {
    if (!loaded || !signedIn || !named) return;
    const code = localStorage.getItem(PENDING_INVITE_KEY);
    if (code) {
      localStorage.removeItem(PENDING_INVITE_KEY);
      router.push({ pathname: '/invite/[code]', params: { code } });
    }
  }, [loaded, signedIn, named, router]);

  if (!loaded) return failed ? <Unreachable retry={retry} /> : null;

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.paper } }}>
      <Stack.Protected guard={signedIn && named} redirectTo={signedIn ? '/name' : '/welcome'}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="commitment/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="commitment/[id]" />
        <Stack.Screen name="kept/[id]" options={{ gestureEnabled: false, animation: 'fade' }} />
        <Stack.Screen name="badge" options={{ gestureEnabled: false, animation: 'fade' }} />
        <Stack.Screen name="activity" />
        <Stack.Screen name="partner/[id]" />
        <Stack.Screen name="circle/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="circle/[id]" />
        <Stack.Screen name="chat/[id]" />
        <Stack.Screen name="stake/[id]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="confirm/[id]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="review/[id]" options={{ presentation: 'modal' }} />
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
      <Stack.Screen name="i" />
    </Stack>
  );
}

// The app opened but your account couldn't be loaded.
function Unreachable({ retry }: { retry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const again = async () => {
    setBusy(true);
    await retry();
    setBusy(false);
  };
  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 16 }}>
      <View style={{ flex: 1, justifyContent: 'center', gap: 8 }}>
        <T weight="semibold" size={26} style={{ textAlign: 'center' }}>Can’t reach pact</T>
        <T tone={color.grey} style={{ textAlign: 'center', lineHeight: 22 }}>Check your connection and try again.</T>
      </View>
      <Button label="Try again" busy={busy} onPress={again} style={{ marginBottom: 8 }} />
    </Screen>
  );
}
