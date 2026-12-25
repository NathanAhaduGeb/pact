import type { ReactNode } from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { KeyboardAvoidingView, Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color } from '@/lib/theme';
import { T } from './ui';

// A bottom sheet on a dimmed background. Tapping outside closes it.
export function Sheet({ open, onClose, title, titleStyle, children }: {
  open: boolean;
  onClose: () => void;
  title?: string;
  titleStyle?: StyleProp<TextStyle>;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={{ flex: 1, backgroundColor: color.scrim }} />
        <View
          style={{
            backgroundColor: color.paper,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            paddingTop: 10,
            paddingHorizontal: 16,
            paddingBottom: Math.max(insets.bottom, 16) + 18,
            gap: 18,
          }}
        >
          <View style={{ alignSelf: 'center', width: 36, height: 5, borderRadius: 3, backgroundColor: color.outline }} />
          {title ? <T weight="semibold" size={20} style={[{ paddingHorizontal: 4 }, titleStyle]}>{title}</T> : null}
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
