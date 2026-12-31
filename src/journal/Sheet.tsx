import { type ComponentRef, useEffect, useRef } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { moveFocus } from '../lib/moveFocus';
import { fontFamily } from '../theme/fonts';
import { colors as themes } from '../theme/tokens';
import { useColors } from '../theme/useColors';

// A second tap, or a tap meant for what was there before, must not post or delete.
const SECOND_TAP_MS = 500;

export type SheetButton = {
  /** Tells it apart when its label changes. */
  id: string;
  label: string;
  onPress: () => void;
  primary?: boolean;
  waiting?: boolean;
  /** Works at once: a tap too early does no harm. */
  atOnce?: boolean;
};

type Props = {
  title: string;
  /** Changes when the sheet turns to something else, which moves the focus to the title. */
  step: string;
  lines: string[];
  /** What went wrong. */
  wrong: string | null;
  /** The lines are news, not a question, so they are read out. */
  isNews: boolean;
  buttons: SheetButton[];
  onClose: () => void;
};

/** Asks about one Listen on top of the Journal, and says what came of it. Mount it to open it. */
export function Sheet({ title, step, lines, wrong, isNews, buttons, onClose }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();

  const heading = useRef<ComponentRef<typeof View>>(null);
  const since = useRef(Infinity);
  const first = useRef(true);
  useEffect(() => {
    since.current = performance.now();
    // As it opens, `onShow` does this.
    if (!first.current) moveFocus(heading.current);
    first.current = false;
  }, [step]);
  const once = (press: () => void) => () => {
    if (performance.now() - since.current >= SECOND_TAP_MS) press();
  };

  // Where the warning is.
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (wrong) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [wrong]);

  // VoiceOver ignores the live regions that announce these elsewhere.
  const news = wrong ?? (isNews ? lines.join(' ') : '');
  useEffect(() => {
    if (news && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(news);
  }, [news]);

  const text = [styles.text, { color: colors.text }];
  return (
    <Modal
      transparent
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      accessibilityLabel={title}
      onRequestClose={onClose}
      // A browser moves the focus to the title by itself.
      onShow={() => {
        if (Platform.OS !== 'web') moveFocus(heading.current);
      }}>
      <View style={[StyleSheet.absoluteFill, styles.shade]} />
      <View style={[styles.space, { paddingTop: insets.top }]}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.background, paddingLeft: insets.left + 24, paddingRight: insets.right + 24, paddingBottom: insets.bottom + 16 },
          ]}>
          {/* All of the text scrolls, a warning too, so that the buttons stay in sight with large text. */}
          <ScrollView ref={scroll} testID="sheet text" style={styles.scroll} contentContainerStyle={styles.content}>
            <View ref={heading} accessible accessibilityRole="header" aria-level={1} tabIndex={-1} style={styles.noOutline}>
              <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
            </View>
            {wrong ? (
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
                {wrong}
              </Text>
            ) : null}
            <View accessibilityLiveRegion="polite" style={styles.content}>
              {lines.map((line) => (
                <Text key={line} style={text}>
                  {line}
                </Text>
              ))}
            </View>
          </ScrollView>
          {buttons.map(({ id, atOnce, onPress, ...button }) => (
            <Button key={id} {...button} onPress={atOnce ? onPress : once(onPress)} />
          ))}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shade: { backgroundColor: themes.light.poster_black, opacity: 0.5 },
  space: { flex: 1, justifyContent: 'flex-end' },
  sheet: { flexShrink: 1, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 24, gap: 12 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { gap: 12 },
  noOutline: { outlineWidth: 0 },
  title: { fontFamily: fontFamily.display, fontSize: 28, textTransform: 'uppercase' },
  text: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22 },
});
