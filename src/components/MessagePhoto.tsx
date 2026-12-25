import { Image, Pressable, View } from 'react-native';
import type { Message } from '@/lib/api';
import { photoBox } from '@/lib/photos';
import { color } from '@/lib/theme';
import { PhotoIcon } from './icons';
import { T } from './ui';

// A photo in a message, at its own shape. Tapping opens it full screen.
export function MessagePhoto({ m, width, radius, onOpen, onHold }: { m: Message; width: number; radius: number; onOpen?: (url: string) => void; onHold?: () => void }) {
  const box = photoBox(m.image_path, width);
  if (!m.image_url) {
    return (
      <View style={{ ...box, borderRadius: radius, backgroundColor: color.track, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
        <PhotoIcon tint={color.muted} />
        <T size={12} tone={color.muted}>Photo didn’t load</T>
      </View>
    );
  }
  const url = m.image_url;
  return (
    <Pressable accessibilityRole="imagebutton" accessibilityLabel="Photo. Opens full screen" disabled={!onOpen} onPress={() => onOpen?.(url)} onLongPress={onHold}>
      <Image source={{ uri: url }} resizeMode="cover" style={{ ...box, borderRadius: radius, backgroundColor: color.track }} />
    </Pressable>
  );
}
