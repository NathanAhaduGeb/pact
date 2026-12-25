import { Pressable, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { T } from './ui';
import { color, shadow } from '@/lib/theme';
import { amount } from '@/lib/format';

// A big tappable count for counter duels: − 7 eggs +
export function Counter({ value, unit, onChange, disabled }: { value: number; unit: string | null; onChange: (n: number) => void; disabled?: boolean }) {
  const step = (d: number) => {
    const next = Math.max(0, Math.min(100000, value + d));
    if (next === value) return;
    Haptics.selectionAsync().catch(() => undefined);
    onChange(next);
  };
  const label = amount(value, unit).slice(String(value).length).trim();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 }}>
      <Pressable
        accessibilityLabel="One less"
        disabled={disabled || value === 0}
        onPress={() => step(-1)}
        style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: color.fill, alignItems: 'center', justifyContent: 'center', opacity: disabled || value === 0 ? 0.4 : 1 }}
      >
        <T weight="semibold" size={26} style={{ lineHeight: 30 }}>−</T>
      </Pressable>
      <View style={{ alignItems: 'center', minWidth: 110 }}>
        <T weight="semibold" size={64} style={{ letterSpacing: -2, lineHeight: 70, fontVariant: ['tabular-nums'] }}>{value}</T>
        <T tone={color.grey} weight="medium">{label}</T>
      </View>
      <Pressable
        accessibilityLabel="One more"
        disabled={disabled}
        onPress={() => step(1)}
        style={[{ width: 72, height: 72, borderRadius: 36, backgroundColor: color.solid, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }, shadow.button]}
      >
        <T weight="semibold" size={34} tone={color.paper} style={{ lineHeight: 38 }}>+</T>
      </Pressable>
    </View>
  );
}
