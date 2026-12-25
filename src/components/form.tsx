import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { clock, stakeOptions } from '@/lib/format';
import { color, headingFont, shadow } from '@/lib/theme';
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
              backgroundColor: on ? color.solid : color.card,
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

// A time, date, or date-and-time field. iOS shows a spinner in a sheet; Android uses the system dialog.
export function TimeField({
  label,
  value,
  onChange,
  mode = 'time',
  display,
  minimumDate,
  maximumDate,
  disabled,
}: {
  label: string;
  value: Date;
  onChange: (d: Date) => void;
  mode?: 'time' | 'date' | 'datetime';
  display?: string;
  minimumDate?: Date;
  maximumDate?: Date; // on Android a date-and-time's time isn't limited, only its day
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);

  const openPicker = () => {
    if (Platform.OS === 'android') {
      // Android calls onChange on cancel too (type "dismissed", with the original date), so check the type.
      if (mode !== 'datetime') {
        DateTimePickerAndroid.open({ value, mode, minimumDate, maximumDate, onChange: (e, picked) => e.type === 'set' && picked && onChange(picked) });
        return;
      }
      DateTimePickerAndroid.open({
        value,
        mode: 'date',
        minimumDate,
        maximumDate,
        onChange: (e, date) => {
          if (e.type !== 'set' || !date) return;
          DateTimePickerAndroid.open({ value: date, mode: 'time', onChange: (e2, time) => e2.type === 'set' && time && onChange(time) });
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
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled}
        onPress={openPicker}
        style={[{ height: 48, borderRadius: 14, backgroundColor: color.card, paddingHorizontal: 14, justifyContent: 'center', opacity: disabled ? 0.45 : 1 }, shadow.card]}
      >
        <T size={15}>{display ?? clock(value)}</T>
      </Pressable>
      {/* Starts, Ends, Starting, Date: in Raleway, with its own letter spacing. */}
      <Sheet open={open} onClose={() => setOpen(false)} title={label} titleStyle={{ ...headingFont, letterSpacing: 0 }}>
        {/* Light theme and ink text whatever the phone's dark mode says, and a real size: centred
            with no width, the spinner measured to nothing and no times showed. 216 is UIDatePicker's height. */}
        <DateTimePicker
          value={draft}
          mode={mode}
          display="spinner"
          minuteInterval={5}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          themeVariant="light"
          textColor={color.ink}
          onChange={(_e, d) => d && setDraft(d)}
          style={{ alignSelf: 'stretch', height: 216 }}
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
                borderColor: color.solid,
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
