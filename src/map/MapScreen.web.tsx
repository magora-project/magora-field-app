import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';
import { MapList } from './MapList';
import { MapStatus } from './MapStatus';
import { useMapData } from './useMapData';

/** The map's contents as a list. It must never import react-native-maps, which is native code. */
export function MapScreen() {
  const data = useMapData();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top + 24 }]}>
      <View style={styles.header}>
        <MapStatus data={data} canMove={false} />
        <Text style={[styles.line, { color: colors.text }]}>The map itself is in the phone app. This list is what is on it.</Text>
      </View>
      <MapList data={data} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { paddingHorizontal: 24, gap: 8 },
  line: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22 },
});
