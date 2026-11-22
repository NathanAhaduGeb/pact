import { View } from 'react-native';
import { color } from '@/lib/theme';
import { CheckIcon, MissIcon, MovedIcon } from './icons';

export type MarkKind = 'kept' | 'missed' | 'moved' | 'open';

// Result marks used in lists: ink circle with a check, chevrons for moved, X for missed, ring for open.
export function ResultMark({ kind, size = 26 }: { kind: MarkKind; size?: number }) {
  if (kind === 'kept') {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center' }}>
        <CheckIcon size={size >= 26 ? 14 : 12} />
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
  return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: color.ring }} />;
}
