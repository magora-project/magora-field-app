import { Tabs } from 'expo-router/js-tabs';
import { Platform, StyleSheet, Text } from 'react-native';

import { fontFamily } from '../../src/theme/fonts';
import { chromeLabel, colors } from '../../src/theme/tokens';
import { useColors } from '../../src/theme/useColors';

// The bar is the same dark chrome in light and dark mode. Tabs are labels only.
const chrome = colors.light.secondary;
const noIcon = () => null;

// Listen is the centre button: its label sits on its own ground.
function listenLabel({ focused }: { focused: boolean }) {
  return (
    <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.label, styles.listen, focused && styles.listenSelected]}>
      Listen
    </Text>
  );
}

export default function TabsLayout() {
  const { background } = useColors();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // Shown for a moment before a tab's first render.
        sceneStyle: { backgroundColor: background },
        tabBarStyle: { backgroundColor: chrome, borderTopColor: chrome },
        tabBarActiveTintColor: colors.dark.live,
        tabBarInactiveTintColor: chromeLabel,
        tabBarIcon: noIcon,
        tabBarIconStyle: styles.noIcon,
        // Centres the label now that there is no icon above it.
        tabBarLabelPosition: 'beside-icon',
        tabBarLabelStyle: styles.label,
      }}>
      <Tabs.Screen name="today" options={{ title: 'Today' }} />
      <Tabs.Screen name="map" options={{ title: 'Map' }} />
      <Tabs.Screen
        name="listen"
        options={{
          title: 'Listen',
          tabBarLabel: listenLabel,
          // A custom label loses the default iOS wording, so say it here.
          tabBarAccessibilityLabel: Platform.OS === 'ios' ? 'Listen, tab, 3 of 5' : undefined,
        }}
      />
      <Tabs.Screen name="places" options={{ title: 'Places' }} />
      <Tabs.Screen name="journal" options={{ title: 'Journal' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  noIcon: { display: 'none' },
  label: { fontFamily: fontFamily.body, fontSize: 13, fontWeight: '400', marginStart: 0, marginEnd: 0 },
  listen: {
    backgroundColor: colors.light.brand,
    color: colors.light.background,
    fontWeight: '700',
    // Narrow padding: a fifth of a small phone only just holds the word.
    minWidth: 60,
    textAlign: 'center',
    paddingHorizontal: 4,
    paddingVertical: 10,
    borderRadius: 18,
    overflow: 'hidden',
  },
  listenSelected: { backgroundColor: colors.dark.live, color: colors.light.text },
});
