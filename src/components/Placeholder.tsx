import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';

/** A tab whose screen is not built yet: its title and what will be there. */
export function Placeholder({ title, line }: { title: string; line: string }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top + 24 }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
        {title}
      </Text>
      <Text style={[styles.line, { color: colors.text }]}>{line}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 24, gap: 12 },
  title: { fontFamily: fontFamily.display, fontSize: 32, textTransform: 'uppercase' },
  line: { fontFamily: fontFamily.body, fontSize: 16 },
});
