// Shared building blocks: text, capsule buttons, cards, chips, info panel, avatars.
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, font, radius, shadow, tierColor, tones, type Tier, type Tone } from '@/lib/theme';
import { initials as toInitials } from '@/lib/format';
import { InfoIcon } from './icons';

type Weight = 'regular' | 'medium' | 'semibold';

export function T({
  weight = 'regular',
  size = 15,
  tone = color.ink,
  style,
  ...rest
}: TextProps & { weight?: Weight; size?: number; tone?: string; style?: StyleProp<TextStyle> }) {
  return (
    <Text
      {...rest}
      style={[{ fontFamily: font[weight], fontSize: size, color: tone, letterSpacing: size >= 20 ? -0.4 : 0 }, style]}
    />
  );
}

export function Screen({ children, style, edges = ['top'] }: { children: ReactNode; style?: StyleProp<ViewStyle>; edges?: ('top' | 'bottom')[] }) {
  return (
    <SafeAreaView edges={edges} style={[{ flex: 1, backgroundColor: color.paper }, style]}>
      {children}
    </SafeAreaView>
  );
}

export function Card({ children, style, big }: { children: ReactNode; style?: StyleProp<ViewStyle>; big?: boolean }) {
  return (
    <View style={[{ backgroundColor: color.card, borderRadius: big ? radius.card : radius.small }, shadow.card, style]}>
      {children}
    </View>
  );
}

// Grouped rows inside one card, separated by hairlines.
export function Row({ children, first, style, onPress }: { children: ReactNode; first?: boolean; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const base: ViewStyle = {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderTopWidth: first ? 0 : 0.5,
    borderTopColor: color.hairline,
    gap: 12,
  };
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.6 }, style]}>
        {children}
      </Pressable>
    );
  }
  return <View style={[base, style]}>{children}</View>;
}

type ButtonKind = 'primary' | 'secondary' | 'quiet';

export function Button({
  label,
  kind = 'primary',
  height = 54,
  busy,
  disabled,
  icon,
  style,
  ...rest
}: Omit<PressableProps, 'style'> & {
  label: string;
  kind?: ButtonKind;
  height?: number;
  busy?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const bg = kind === 'primary' ? color.ink : kind === 'secondary' ? color.fill : 'transparent';
  const fg = kind === 'primary' ? color.paper : color.ink;
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={off}
      {...rest}
      style={({ pressed }) => [
        {
          height,
          borderRadius: height / 2,
          backgroundColor: bg,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 8,
          paddingHorizontal: 22,
          opacity: disabled ? 0.38 : pressed ? 0.85 : 1,
          transform: [{ scale: pressed ? 0.985 : 1 }],
        },
        kind === 'primary' && !disabled ? shadow.button : null,
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : (
        <>
          {icon}
          <T weight="semibold" size={height >= 52 ? 17 : 15} tone={fg}>{label}</T>
        </>
      )}
    </Pressable>
  );
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{
        minHeight: 40,
        paddingHorizontal: 16,
        borderRadius: 20,
        justifyContent: 'center',
        backgroundColor: on ? color.ink : color.card,
        borderWidth: on ? 0 : 1,
        borderColor: color.hairline,
      }}
    >
      <T weight="semibold" tone={on ? color.paper : color.ink}>{label}</T>
    </Pressable>
  );
}

export function Label({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <T weight="medium" size={13} tone={color.grey} style={[{ paddingHorizontal: 4 }, style]}>{children}</T>;
}

// The grey informational panel used wherever money is explained.
export function InfoPanel({ text, footnote }: { text: string; footnote?: string }) {
  return (
    <View style={{ backgroundColor: color.panel, borderRadius: 20, paddingVertical: 14, paddingLeft: 12, paddingRight: 16, gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ marginTop: 2, marginLeft: -2 }}><InfoIcon /></View>
        <T size={13} tone={color.grey} style={{ flex: 1, lineHeight: 19.5 }}>{text}</T>
      </View>
      {footnote ? (
        <T size={12} tone={color.soft} style={{ textAlign: 'center', lineHeight: 18, paddingTop: 10, marginLeft: 4, borderTopWidth: 0.5, borderTopColor: 'rgba(17,17,17,0.12)' }}>
          {footnote}
        </T>
      ) : null}
    </View>
  );
}

export function Avatar({ name, tone = 'slate', size = 44, ring }: { name: string; tone?: Tone; size?: number; ring?: 'live' | 'quiet' | 'none' }) {
  const [a, b] = tones[tone] ?? tones.slate;
  const inner = ring && ring !== 'none' ? size - 10 : size;
  const face = (
    <LinearGradient colors={[a, b]} style={{ width: inner, height: inner, borderRadius: inner / 2, alignItems: 'center', justifyContent: 'center' }}>
      <T weight="semibold" size={Math.round(inner * 0.34)} tone="#FFFFFF" style={{ letterSpacing: 0.3 }}>{toInitials(name)}</T>
    </LinearGradient>
  );
  if (!ring || ring === 'none') return face;
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
      borderWidth: ring === 'live' ? 2.5 : 1, borderColor: ring === 'live' ? color.accent : color.hairline,
    }}>
      {face}
    </View>
  );
}

export function TierWord({ tier, size = 13, weight = 'semibold' }: { tier: Tier; size?: number; weight?: Weight }) {
  return <T weight={weight} size={size} tone={tierColor[tier]}>{tier}</T>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <T size={13} tone={color.danger} style={{ paddingHorizontal: 4 }}>{children}</T>;
}

export function Loading() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator color={color.grey} />
    </View>
  );
}
