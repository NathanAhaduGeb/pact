import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { clock, stakeOptions } from '@/lib/format';
import { color, shadow } from '@/lib/theme';
import type { StakeKind } from '@/lib/types';
import { Sheet } from './Sheet';
import { Button, Label, T } from './ui';

const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function DayPicker({ days, onChange }: { days: boolean[]; onChange: (next: boolean[]) => void }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      {LETTERS.map((letter, i) => {
        const on = days[i];
        return (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={NAMES[i]}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(days.map((v, k) => (k === i ? !v : v)))}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: on ? color.ink : color.card,
              borderWidth: on ? 0 : 1,
              borderColor: color.hairline,
            }}
          >
            <T weight="semibold" size={14} tone={on ? color.paper : color.grey}>{letter}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

// A time (or date and time) field. iOS shows a spinner in a sheet; Android uses the system dialog.
export function TimeField({
  label,
  value,
  onChange,
  mode = 'time',
  display,
}: {
  label: string;
  value: Date;
  onChange: (d: Date) => void;
  mode?: 'time' | 'datetime';
  display?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);

  const openPicker = () => {
    if (Platform.OS === 'android') {
      if (mode === 'time') {
        DateTimePickerAndroid.open({ value, mode: 'time', onChange: (_e, time) => time && onChange(time) });
        return;
      }
      DateTimePickerAndroid.open({
        value,
        mode: 'date',
        onChange: (_e, date) => {
          if (!date) return;
          DateTimePickerAndroid.open({ value: date, mode: 'time', onChange: (_e2, time) => time && onChange(time) });
        },
      });
      return;
    }
    setDraft(value);
    setOpen(true);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${display ?? clock(value)}`}
        onPress={openPicker}
        style={[{ height: 48, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 14, justifyContent: 'center' }, shadow.card]}
      >
        <T size={15}>{display ?? clock(value)}</T>
      </Pressable>
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>
        <DateTimePicker
          value={draft}
          mode={mode}
          display="spinner"
          minuteInterval={5}
          onChange={(_e, d) => d && setDraft(d)}
          style={{ alignSelf: 'center' }}
        />
        <Button label="Done" onPress={() => { onChange(draft); setOpen(false); }} />
      </Sheet>
    </>
  );
}

export function StakePicker({ value, onChange }: { value: StakeKind; onChange: (k: StakeKind) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {stakeOptions.map((o) => {
        const on = value === o.id;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.id)}
            style={[
              {
                width: '48.5%',
                minHeight: 68,
                paddingVertical: 13,
                paddingHorizontal: 16,
                borderRadius: 20,
                backgroundColor: color.card,
                gap: 2,
                borderWidth: on ? 1.5 : 0,
                borderColor: color.ink,
              },
              shadow.card,
            ]}
          >
            <T weight="semibold">{o.label}</T>
            <T size={12} tone={color.grey}>{o.sub}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, right, children }: { label: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Label>{label}</Label>
        {right}
      </View>
      {children}
    </View>
  );
}
