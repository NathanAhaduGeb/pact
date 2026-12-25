// The pact rock, traced from the logo: a light top, a mid front and a dark right side.
import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

const OUTLINE = 'M0 45L1 35L4 28L12 16L19 10L37 1L48 0L64 2L71 6L83 18L87 31L88 38L83 48L78 54L72 56L51 59L24 59L9 56L1 52Z';
const TOP = 'M16.5 12L19 10L37 1L48 0L64 2L66.5 3.5L62.5 19.5L33 22.5Z';
const SIDE = 'M66.5 3.5L71 6L83 18L87 31L88 38L83 48L78 54L72 56L61.5 57.5L62.5 19.5Z';
const VIEW_W = 90;
const VIEW_H = 61;

export const rockTone = { top: '#8D877D', front: '#5D574F', side: '#494540' };

// Height for a rock drawn `width` wide.
export const rockHeight = (width: number) => (width * VIEW_H) / VIEW_W;

export function Rock({ width }: { width: number }) {
  return (
    <Svg width={width} height={rockHeight(width)} viewBox={`-1 -1 ${VIEW_W} ${VIEW_H}`}>
      {/* The thin strokes in each face's own colour soften the corners, like the logo's. */}
      <Path d={OUTLINE} fill={rockTone.front} stroke={rockTone.front} strokeWidth={1.2} strokeLinejoin="round" />
      <Path d={TOP} fill={rockTone.top} stroke={rockTone.top} strokeWidth={0.6} strokeLinejoin="round" />
      <Path d={SIDE} fill={rockTone.side} stroke={rockTone.side} strokeWidth={0.6} strokeLinejoin="round" />
    </Svg>
  );
}

// The loading indicator: the rock turning slowly. Still, if the phone asks for less motion.
export function RockSpinner({ width = 40 }: { width?: number }) {
  const reduced = useReducedMotion();
  const turn = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    turn.set(withRepeat(withTiming(1, { duration: 1800, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(turn);
  }, [reduced, turn]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 360}deg` }] }));
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading" style={{ width, height: width, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={spin}>
        <Rock width={width} />
      </Animated.View>
    </View>
  );
}
