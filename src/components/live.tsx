// Live-state pieces from the canvas: the gold sun tint on Home and the live dot.
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { color } from '@/lib/theme';

// A soft gold glow in the top-right corner. Sits behind the screen's content.
// CSS on the canvas: radial-gradient(80% 40% at 100% 0%, ...). The SVG covers the
// top half, so an objectBoundingBox radius of 0.8 gives 80% wide by 40% of the screen tall.
export function SunTint() {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { bottom: '50%' }]}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <RadialGradient id="sun" cx="1" cy="0" fx="1" fy="0" r="0.8" gradientUnits="objectBoundingBox">
            <Stop offset="0" stopColor="rgb(218,172,82)" stopOpacity={0.24} />
            <Stop offset="0.4" stopColor="rgb(218,172,82)" stopOpacity={0.1} />
            <Stop offset="0.7" stopColor="rgb(218,172,82)" stopOpacity={0.03} />
            <Stop offset="1" stopColor="rgb(218,172,82)" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#sun)" />
      </Svg>
    </View>
  );
}

// The solid deep-gold dot for "working on it now", with a faint 4px halo.
export function LiveDot({ label }: { label: string }) {
  return (
    <View accessibilityLabel={label} style={{ width: 18, height: 18, borderRadius: 9, margin: -4, backgroundColor: 'rgba(140,106,31,0.14)', alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color.accent }} />
    </View>
  );
}
