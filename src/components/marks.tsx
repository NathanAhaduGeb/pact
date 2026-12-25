import { View } from 'react-native';
import { color } from '@/lib/theme';
import { MissIcon, MovedIcon } from './icons';
import { Rock } from './rock';

export type MarkKind = 'kept' | 'missed' | 'moved' | 'waiting' | 'open';

// Result marks used in lists: the pact rock for kept, chevrons for moved, X for missed,
// a ring for open, with three dots in it while someone has yet to confirm.
export function ResultMark({ kind, size = 26 }: { kind: MarkKind; size?: number }) {
  if (kind === 'kept') {
    // The rock is wider than it is tall, so it's drawn a little wider than `size` to carry the same weight.
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Rock width={Math.round(size * 1.15)} />
      </View>
    );
  }
  if (kind === 'moved') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <MovedIcon />
      </View>
    );
  }
  if (kind === 'missed') {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color.card, borderWidth: 1.2, borderColor: color.outline, alignItems: 'center', justifyContent: 'center' }}>
        <MissIcon />
      </View>
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: color.ring, flexDirection: 'row', gap: 2.5, alignItems: 'center', justifyContent: 'center' }}>
      {kind === 'waiting' ? [0, 1, 2].map((i) => <View key={i} style={{ width: 3, height: 3, borderRadius: 1.5, backgroundColor: color.grey }} />) : null}
    </View>
  );
}
