import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

const INKS = ['#111111', '#3A3A3A', '#777673', '#B4B3B0'];

type Bit = { dx: number; peak: number; fall: number; spin: number; delay: number; shape: 'bar' | 'dot' | 'square'; ink: string; size: number };

// Deterministic so it looks the same every time.
function makeBits(count: number): Bit[] {
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  return Array.from({ length: count }, (_, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    return {
      dx: side * (20 + rand() * 100),
      peak: -(50 + rand() * 60),
      fall: 30 + rand() * 50,
      spin: (rand() > 0.5 ? 1 : -1) * (180 + rand() * 240),
      delay: rand() * 90,
      shape: (['bar', 'dot', 'square'] as const)[i % 3],
      ink: INKS[i % INKS.length],
      size: 1.6 + rand() * 1.2,
    };
  });
}

function Piece({ bit }: { bit: Bit }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(bit.delay, withTiming(1, { duration: 1700, easing: Easing.out(Easing.quad) }));
  }, [bit.delay, t]);
  const style = useAnimatedStyle(() => {
    const p = t.value;
    const rise = Math.min(1, p / 0.3);
    const y = p < 0.3 ? bit.peak * (1 - Math.pow(1 - rise, 3)) : bit.peak + (bit.fall - bit.peak) * ((p - 0.3) / 0.7) ** 2;
    return {
      opacity: p < 0.05 ? p * 20 : p > 0.6 ? Math.max(0, 1 - (p - 0.6) / 0.4) : 1,
      transform: [{ translateX: bit.dx * p }, { translateY: y }, { rotate: `${bit.spin * p}deg` }],
    };
  });
  const dims =
    bit.shape === 'bar'
      ? { width: 8, height: 2.6, borderRadius: 1.3 }
      : bit.shape === 'dot'
        ? { width: bit.size * 2, height: bit.size * 2, borderRadius: bit.size }
        : { width: 4.4, height: 4.4, borderRadius: 1 };
  return <Animated.View style={[{ position: 'absolute', backgroundColor: bit.ink }, dims, style]} />;
}

// A one-off burst of small ink confetti above the "Kept" tick.
export function Confetti() {
  const bits = useMemo(() => makeBits(24), []);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: '50%', top: 36, width: 0, height: 0 }}>
      {bits.map((b, i) => <Piece key={i} bit={b} />)}
    </View>
  );
}
