import { Tabs } from 'expo-router';
import { Dock } from '@/components/Dock';
import { color } from '@/lib/theme';

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: color.paper } }}
      tabBar={(props) => <Dock state={props.state} navigateToTab={props.navigateToTab} />}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="people" />
      <Tabs.Screen name="ledger" />
    </Tabs>
  );
}
