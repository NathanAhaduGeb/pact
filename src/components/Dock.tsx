import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, shadow } from '@/lib/theme';
import { HomeTabIcon, LedgerTabIcon, PeopleTabIcon } from './icons';
import { T } from './ui';

const ITEMS = [
  { name: 'index', label: 'Home', Icon: HomeTabIcon },
  { name: 'people', label: 'People', Icon: PeopleTabIcon },
  { name: 'ledger', label: 'Ledger', Icon: LedgerTabIcon },
] as const;

type TabBarProps = {
  state: { index: number; routes: { key: string; name: string }[] };
  navigateToTab: (routeKey: string) => void;
};

const DOCK_HEIGHT = 60;
const dockBottom = (bottomInset: number) => Math.max(bottomInset, 12) + 4;
// Space a screen leaves at its bottom so its last content sits 8px above the dock.
export const dockClearance = (bottomInset: number) => dockBottom(bottomInset) + DOCK_HEIGHT + 8;

// The floating three-tab dock from the designs.
export function Dock({ state, navigateToTab }: TabBarProps) {
  const insets = useSafeAreaInsets();
  const current = state.routes[state.index]?.name;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: dockBottom(insets.bottom), alignItems: 'center' }}>
      <View
        style={[
          {
            height: DOCK_HEIGHT,
            paddingHorizontal: 6,
            borderRadius: 30,
            backgroundColor: 'rgba(255,255,255,0.96)',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            borderWidth: 0.5,
            borderColor: 'rgba(17,17,17,0.08)',
          },
          shadow.dock,
        ]}
      >
        {ITEMS.map(({ name, label, Icon }) => {
          const route = state.routes.find((r) => r.name === name);
          const active = current === name;
          return (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
              onPress={() => {
                if (route && !active) navigateToTab(route.key);
              }}
              style={{
                width: 72,
                height: 48,
                borderRadius: 24,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                backgroundColor: active ? color.fill : 'transparent',
              }}
            >
              <Icon active={active} />
              <T weight={active ? 'semibold' : 'medium'} size={10.5} tone={active ? color.ink : color.muted}>{label}</T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
