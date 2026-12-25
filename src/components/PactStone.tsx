import { useEffect, useMemo, useState } from 'react';
import { PanResponder, View, type LayoutChangeEvent } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, {
  cancelAnimation, Easing, useAnimatedProps, useDerivedValue, useReducedMotion,
  useSharedValue, withSequence, withTiming, type DerivedValue, type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, Path, RadialGradient, Stop } from 'react-native-svg';
import { color } from '@/lib/theme';
import { GROUND, projectStone, SHADES } from './stoneSurface';
import { T } from './ui';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const turn = Math.PI * 2;
const shades = Array.from({ length: SHADES }, (_, i) => i);
type Surface = DerivedValue<ReturnType<typeof projectStone>>;

// Coast in the direction of release and ease onto the nearest broad base.
// These animations run only while the stone is moving.
function settle(axis: SharedValue<number>, velocity: number) {
  const drift = Number.isFinite(velocity) ? Math.max(-2.3, Math.min(2.3, velocity * 0.16)) : 0;
  const end = axis.get() + drift;
  const rest = Math.round(end / turn) * turn;
  const home = withTiming(rest, { duration: 460, easing: Easing.inOut(Easing.cubic) });
  axis.set(Math.abs(drift) < 0.04 ? home : withSequence(
    withTiming(end, { duration: 160 + Math.abs(drift) * 80, easing: Easing.out(Easing.quad) }),
    home,
  ));
}

function makeInteractions(
  yaw: SharedValue<number>, pitch: SharedValue<number>, lift: SharedValue<number>, size: number, reduced: boolean,
) {
  const speed = Math.PI / size;
  let x = 0, y = 0;
  const tap = () => {
    if (reduced) yaw.set(yaw.get() + Math.PI / 6);
    else {
      settle(yaw, 8);
      settle(pitch, -1.5);
    }
  };
  return {
    onAccessibilityTap: tap,
    ...PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        cancelAnimation(yaw);
        cancelAnimation(pitch);
        x = yaw.get() % turn;
        y = pitch.get() % turn;
        if (!reduced) lift.set(withTiming(6, { duration: 110 }));
      },
      onPanResponderMove: (_, g) => {
        yaw.set(x + g.dx * speed);
        pitch.set(y - g.dy * speed);
      },
      onPanResponderRelease: (_, g) => {
        lift.set(withTiming(0, { duration: 290, easing: Easing.in(Easing.quad) }));
        if (Math.hypot(g.dx, g.dy) < 3) tap();
        else if (!reduced) {
          settle(yaw, g.vx * speed * 1000);
          settle(pitch, -g.vy * speed * 1000);
        }
      },
      onPanResponderTerminate: () => {
        lift.set(withTiming(0));
        settle(yaw, 0);
        settle(pitch, 0);
      },
    }).panHandlers,
  };
}

// Fits the space left between the details and the buttons. Too little room and it doesn't show.
export function PactStone() {
  const [size, setSize] = useState(0);
  const [touched, setTouched] = useState(false);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const s = Math.min(width * 0.61, height - 36, 230);
    setSize(s >= 120 ? Math.round(s) : 0);
  };
  return (
    <View onLayout={onLayout} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      {size ? (
        <>
          <Stone size={size} onTouch={() => setTouched(true)} />
          <T size={13} tone={color.muted} style={{ marginTop: -6, opacity: touched ? 0 : 1 }}>Drag to turn</T>
        </>
      ) : null}
    </View>
  );
}

function Stone({ size, onTouch }: { size: number; onTouch: () => void }) {
  const reduced = useReducedMotion();
  const yaw = useSharedValue(0);
  const pitch = useSharedValue(0);
  const lift = useSharedValue(0);

  // Rolls into place when the page opens.
  useEffect(() => {
    if (!reduced) {
      yaw.set(-0.42);
      pitch.set(0.1);
      settle(yaw, 3.7);
      settle(pitch, -0.8);
    }
    return () => [yaw, pitch, lift].forEach(cancelAnimation);
  }, [reduced, yaw, pitch, lift]);

  const interactions = useMemo(
    () => makeInteractions(yaw, pitch, lift, size, reduced),
    [yaw, pitch, lift, size, reduced],
  );

  const surface = useDerivedValue(() => projectStone(yaw.get(), pitch.get(), lift.get()));

  return (
    <View
      {...interactions}
      onTouchStart={onTouch}
      accessible
      accessibilityRole="button"
      accessibilityLabel="Turn the stone"
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    >
      {/* Extra drawing room for a vertical flick. */}
      <Svg width={size * 1.25} height={size * 1.25} viewBox="-14 -14 140 140" pointerEvents="none">
        <Ground surface={surface} />
        {shades.map((i) => {
          const tone = 46 + (i / (SHADES - 1)) * 146;
          const ink = `rgb(${Math.round(tone * 1.03 + 3)},${Math.round(tone)},${Math.round(tone * 0.94)})`;
          return <Layer key={i} surface={surface} index={i} ink={ink} />;
        })}
        <Layer surface={surface} index={SHADES} ink="#ffedd1" />
        <Layer surface={surface} index={SHADES + 1} ink="#1e170f" />
      </Svg>
    </View>
  );
}

function Layer({ surface, index, ink }: { surface: Surface; index: number; ink: string }) {
  const props = useAnimatedProps(() => ({ d: surface.get().paths[index] || 'M0 0' }));
  const grain = index >= SHADES;
  return (
    <AnimatedPath animatedProps={props} fill={grain ? 'none' : ink} stroke={ink}
      strokeWidth={0.4} strokeLinejoin="round" strokeLinecap="round" opacity={grain ? 0.19 : 1} />
  );
}

function Ground({ surface }: { surface: Surface }) {
  const floor = useAnimatedProps(() => {
    const { width, air } = surface.get();
    return { rx: width * (0.68 + air * 0.05), ry: 6.6 + air * 3, opacity: 0.27 - 0.18 * air };
  });
  const contact = useAnimatedProps(() => {
    const { width, air } = surface.get();
    return { rx: width * 0.48, opacity: Math.max(0, 0.77 - air * 1.65) };
  });
  return (
    <>
      <Defs>
        <RadialGradient id="stoneShadow">
          <Stop offset="0" stopColor="#24190f" />
          <Stop offset="0.48" stopColor="#261c13" stopOpacity={0.65} />
          <Stop offset="1" stopColor="#392716" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <AnimatedEllipse cx={60} cy={GROUND + 0.5} fill="url(#stoneShadow)" animatedProps={floor} />
      <AnimatedEllipse cx={56} cy={GROUND - 0.4} ry={2.5} fill="url(#stoneShadow)" animatedProps={contact} />
    </>
  );
}
