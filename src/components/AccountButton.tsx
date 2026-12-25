// Your account button on Today: the pact rock. Each time you come to the page it flips over (top to
// bottom) to show your account circle for a moment, then flips back to the rock. Tapping it opens
// Settings at any point, rock or circle.
import { useCallback } from 'react';
import { Pressable, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import { color } from '@/lib/theme';
import { Rock } from './rock';
import { T } from './ui';

const SIZE = 44;
// How many times it has played since the app opened. Module state, so it lasts as long as the app does.
const MAX_PLAYS = 3;
let plays = 0;

export function AccountButton({ initials, onPress }: { initials: string; onPress: () => void }) {
  const reduced = useReducedMotion();
  // Degrees around the horizontal axis. The rock is the front of the coin, your circle its back:
  // a quick one and a half turns (540) lands on the circle, another (1080) back on the rock.
  const turn = useSharedValue(0);

  // Plays each time Today comes into view (opening the app, or coming back from another page or tab),
  // the first 3 times after the app opens.
  useFocusEffect(
    useCallback(() => {
      if (reduced || plays >= MAX_PLAYS) return;
      plays += 1;
      const flip = { duration: 700, easing: Easing.out(Easing.cubic) };
      turn.set(0);
      turn.set(withDelay(350, withSequence(withTiming(540, flip), withDelay(1300, withTiming(1080, flip)))));
      return () => {
        cancelAnimation(turn);
        turn.set(0);
      };
    }, [reduced, turn]),
  );

  const front = useAnimatedStyle(() => ({ transform: [{ perspective: 400 }, { rotateX: `${turn.get()}deg` }] }));
  const back = useAnimatedStyle(() => ({ transform: [{ perspective: 400 }, { rotateX: `${turn.get() + 180}deg` }] }));

  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Your account and settings" onPress={onPress} hitSlop={4} style={{ width: SIZE, height: SIZE }}>
      <Animated.View style={[{ position: 'absolute', width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center', backfaceVisibility: 'hidden' }, front]}>
        <View style={{ marginTop: 2 }}><Rock width={SIZE - 4} /></View>
      </Animated.View>
      <Animated.View
        style={[{ position: 'absolute', width: SIZE, height: SIZE, borderRadius: SIZE / 2, backgroundColor: color.solid, alignItems: 'center', justifyContent: 'center', backfaceVisibility: 'hidden' }, back]}
      >
        <T weight="semibold" size={15} tone={color.paper} style={{ letterSpacing: 0.3 }}>{initials}</T>
      </Animated.View>
    </Pressable>
  );
}
