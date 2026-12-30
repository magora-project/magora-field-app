import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../components/Button';
import { useAnnounce } from '../lib/useAnnounce';
import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';
import type { MapData } from './useMapData';
import { status } from './words';

/** The screen's title, what was found, and what went wrong, with a retry. `children`: more buttons. */
export function MapStatus({ data, canMove, children }: { data: MapData; canMove: boolean; children?: ReactNode }) {
  const colors = useColors();
  const { summary, note, problem } = status(data, canMove);

  useAnnounce([problem, summary, note].filter(Boolean).join('. '));

  const text = [styles.text, { color: colors.text }];
  return (
    <View style={styles.status}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
        Map
      </Text>
      {problem ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
          {problem}
        </Text>
      ) : null}
      <View accessibilityLiveRegion="polite">
        {summary ? <Text style={text}>{summary}</Text> : null}
        {note ? <Text style={text}>{note}</Text> : null}
      </View>
      {problem || children ? (
        <View style={styles.buttons}>
          {problem ? <Button label="Try again" onPress={data.reload} /> : null}
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  status: { gap: 8 },
  title: { fontFamily: fontFamily.display, fontSize: 32, textTransform: 'uppercase' },
  text: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
