// Shared building blocks: text, capsule buttons, cards, chips, info panel, avatars.
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, font, radius, shadow, tierColor, tones, type Tier, type Tone } from '@/lib/theme';
import { initials as toInitials } from '@/lib/format';
import { AlertIcon, InfoIcon } from './icons';
import { RockSpinner } from './rock';

type Weight = 'regular' | 'medium' | 'semibold';

// Display sizes get the canvas designs' tighter tracking (about -2.2% of the size, what the
// hand-set titles use); text sizes keep the font's own spacing.
const tracking = (size: number) => (size >= 20 ? -Math.round(size * 2.2) / 100 : 0);

// Rows inside Details sit on the page, so they line up with its text instead of a card's inset.
// The value is the colour of the values on the right (null outside a details list).
const InDetails = createContext<string | null>(null);

export function T({
  weight = 'regular',
  size = 15,
  tone,
  style,
  ...rest
}: TextProps & { weight?: Weight; size?: number; tone?: string; style?: StyleProp<TextStyle> }) {
  // In a details list, text with no colour of its own is a value: the list's value colour (labels pass grey).
  const valueTone = useContext(InDetails);
  return (
    <Text
      {...rest}
      // includeFontPadding (Android only): without it the text sits low in pills, chips and buttons.
      style={[{ ...font[weight], fontSize: size, color: tone ?? valueTone ?? color.ink, letterSpacing: tracking(size), includeFontPadding: false }, style]}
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

// A list of details ("When", "On it", "Before"/"Now") straight on the page: hairlines above, between
// and below the rows, no white box.
export function Details({ children, style, valueTone = color.brown }: { children: ReactNode; style?: StyleProp<ViewStyle>; valueTone?: string }) {
  return (
    <InDetails.Provider value={valueTone}>
      <View style={[{ borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.hairline }, style]}>
        {children}
      </View>
    </InDetails.Provider>
  );
}

// Grouped rows inside one card (or Details), separated by hairlines.
export function Row({ children, first, style, onPress }: { children: ReactNode; first?: boolean; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const plain = useContext(InDetails) !== null;
  const base: ViewStyle = {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: plain ? 2 : 18,
    borderTopWidth: first ? 0 : plain ? StyleSheet.hairlineWidth : 0.5,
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
  const bg = kind === 'primary' ? color.solid : kind === 'secondary' ? color.fill : 'transparent';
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

export function Chip({ label, on, onPress, style }: { label: string; on: boolean; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[{
        minHeight: 40,
        paddingHorizontal: 16,
        borderRadius: 20,
        justifyContent: 'center',
        backgroundColor: on ? color.solid : color.card,
        borderWidth: on ? 0 : 1,
        borderColor: color.hairline,
      }, style]}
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

// "story" puts a story-style gradient ring round the face: this person is on something right now.
// `size` is always the face, so a ringed face is as big as everyone else's; the ring (and a gap of
// the background colour: paper, or card on a card) sits outside it without taking up any room.
export function Avatar({ name, tone = 'slate', size = 44, ring, gapColor = color.paper }: { name: string; tone?: Tone; size?: number; ring?: 'story' | 'none'; gapColor?: string }) {
  const [a, b] = tones[tone] ?? tones.slate;
  const band = size >= 48 ? 2.5 : 2;
  const outer = size + band * 4;
  const face = (
    <LinearGradient colors={[a, b]} style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }}>
      <T weight="semibold" size={Math.round(size * 0.34)} tone="#FFFFFF" style={{ letterSpacing: 0.3 }}>{toInitials(name)}</T>
    </LinearGradient>
  );
  if (ring !== 'story') return face;
  return (
    <LinearGradient colors={color.story} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={{ width: outer, height: outer, margin: -band * 2, borderRadius: outer / 2, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: outer - band * 2, height: outer - band * 2, borderRadius: outer / 2, backgroundColor: gapColor, alignItems: 'center', justifyContent: 'center' }}>
        {face}
      </View>
    </LinearGradient>
  );
}

// Overlapping faces for a group, at most three, with "+n" after.
export function AvatarStack({ people, size = 30 }: { people: { display_name: string; tone: Tone }[]; size?: number }) {
  const shown = people.slice(0, 3);
  const extra = people.length - shown.length;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {shown.map((p, i) => (
        <View key={i} style={{ marginLeft: i === 0 ? 0 : -size * 0.32, borderRadius: (size + 4) / 2, borderWidth: 2, borderColor: color.card, zIndex: 3 - i }}>
          <Avatar name={p.display_name} tone={p.tone} size={size} />
        </View>
      ))}
      {extra > 0 ? <T weight="semibold" size={12} tone={color.grey} style={{ marginLeft: 6 }}>+{extra}</T> : null}
    </View>
  );
}

export function TierWord({ tier, size = 13, weight = 'semibold' }: { tier: Tier; size?: number; weight?: Weight }) {
  return <T weight={weight} size={size} tone={tierColor[tier]}>{tier}</T>;
}

// A value like "$20 pot ($10 each)": the main part semibold, the bracketed part grey, same size.
export function SplitValue({ main, aside, size = 15 }: { main: string; aside?: string | null; size?: number }) {
  return (
    <T weight="semibold" size={size} numberOfLines={1} style={{ flexShrink: 1, textAlign: 'right' }}>
      {main}
      {aside ? <T size={size} tone={color.soft}>{` ${aside}`}</T> : null}
    </T>
  );
}

// Something went wrong: one plain sentence on a soft red panel, read out by screen readers.
// With onRetry it also offers "Try again", for a screen that couldn't load.
export function ErrorText({ children, onRetry, style }: { children: ReactNode; onRetry?: () => void; style?: StyleProp<ViewStyle> }) {
  useEffect(() => {
    // Android announces through accessibilityLiveRegion below; iOS needs telling.
    if (Platform.OS === 'ios' && typeof children === 'string' && children) AccessibilityInfo.announceForAccessibility(children);
  }, [children]);
  if (!children) return null;
  const text = onRetry && typeof children === 'string' ? children.replace(/\s*Try again\.?$/i, '') : children;
  return (
    <Animated.View
      entering={FadeIn.duration(180)}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 12, paddingLeft: 12, paddingRight: 16, borderRadius: 14, backgroundColor: color.dangerTint, borderWidth: StyleSheet.hairlineWidth, borderColor: color.dangerLine }, style]}
    >
      <View style={{ marginTop: 2 }}><AlertIcon /></View>
      <T size={14} weight="medium" tone={color.danger} style={{ flexGrow: 1, flexShrink: 1, lineHeight: 20 }}>{text}</T>
      {onRetry ? (
        // A plain text action in the panel's own colour, at the end of the line.
        <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={12} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
          <T size={14} weight="semibold" tone={color.danger} style={{ lineHeight: 20 }}>Try again</T>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

export function Loading() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <RockSpinner />
    </View>
  );
}
