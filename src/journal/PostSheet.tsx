import { type ComponentRef, useEffect, useRef } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { moveFocus } from '../lib/moveFocus';
import { ACCOUNT_PROBLEMS, consentLines, POSTED_LINE } from '../listen/consent';
import { fontFamily } from '../theme/fonts';
import { colors as themes } from '../theme/tokens';
import { useColors } from '../theme/useColors';
import type { Asked } from './useJournal';
import { voicesIn } from './words';

// A second tap, or a tap meant for what was there before, must not post.
const SECOND_TAP_MS = 500;

const TITLES: Record<Asked['step'], string> = {
  ask: 'Post this Listen?',
  posted: 'Posted',
  gone: 'This Listen is gone',
};

function linesOf({ listen, step }: Asked): string[] {
  if (step === 'posted') return [POSTED_LINE];
  if (step === 'gone') {
    // Not whether it was ever public: an earlier try, or the portal, can have posted it.
    return ['It is no longer in your account. It may have been deleted somewhere else.'];
  }
  const made = new Date(listen.detected_at).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
  return [
    // Nothing was hidden or cut short here, so "not listed here" below is about these.
    `Heard: ${voicesIn(listen).join(', ')}.`,
    `Made on ${made}.`,
    ...consentLines('not-kept'),
    'If you described the place on the Magora portal, its habitat, canopy, water and disturbance are public too.',
    ...(listen.range_status === 'quarantined' ? ['Its clearest sound is unusual for this area, so it may be kept off the map.'] : []),
  ];
}

function problemOf({ listen, step, problem }: Asked, posting: boolean): string | null {
  if (step !== 'ask' || posting) return null;
  if (problem) {
    const doubt = listen.tried === 'no-answer' ? ' An earlier try to post this got no answer, so it may be on the map.' : '';
    return ACCOUNT_PROBLEMS[problem] + doubt;
  }
  if (listen.tried === 'no-answer') return 'We could not confirm the post, so it may be on the map. Post again to be sure.';
  if (listen.tried === 'still-private') {
    return 'The post got no answer. When Magora checked after that, this Listen was still private. Check your connection, then try again.';
  }
  return null;
}

type Props = { asked: Asked; posting: boolean; onPost: () => void; onSignIn: () => void; onClose: () => void };

/** Asks before a Listen is made public, and says what came of it. Mount it to open it. */
export function PostSheet({ asked, posting, onPost, onSignIn, onClose }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { listen, step } = asked;
  const lines = linesOf(asked);
  const wrong = problemOf(asked, posting);

  const title = useRef<ComponentRef<typeof View>>(null);
  const since = useRef(Infinity);
  const first = useRef(true);
  useEffect(() => {
    since.current = performance.now();
    // As it opens, `onShow` does this.
    if (!first.current) moveFocus(title.current);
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
  const news = wrong ?? (step === 'ask' ? '' : lines.join(' '));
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
      accessibilityLabel={TITLES[step]}
      onRequestClose={onClose}
      // A browser moves the focus to the title by itself.
      onShow={() => {
        if (Platform.OS !== 'web') moveFocus(title.current);
      }}>
      <View style={[StyleSheet.absoluteFill, styles.shade]} />
      <View style={[styles.space, { paddingTop: insets.top }]}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.background, paddingLeft: insets.left + 24, paddingRight: insets.right + 24, paddingBottom: insets.bottom + 16 },
          ]}>
          {/* All of the text scrolls, a warning too, so that the buttons stay in sight with large text. */}
          <ScrollView ref={scroll} testID="post text" style={styles.scroll} contentContainerStyle={styles.content}>
            <View ref={title} accessible accessibilityRole="header" aria-level={1} tabIndex={-1} style={styles.noOutline}>
              <Text style={[styles.title, { color: colors.text }]}>{TITLES[step]}</Text>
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
          {step === 'ask' ? (
            <>
              <Button key="post" primary label={posting ? 'Posting…' : 'Post to the map'} waiting={posting} onPress={once(onPost)} />
              {!posting && (asked.problem === 'signed-out' || asked.problem === 'wrong-account') ? (
                <Button key="sign in" label="Sign in" onPress={once(onSignIn)} />
              ) : null}
              <Button
                key="leave"
                label={listen.tried === 'no-answer' ? 'Close' : 'Keep it private'}
                waiting={posting}
                onPress={onClose}
              />
            </>
          ) : (
            <Button key="done" primary label="Done" onPress={once(onClose)} />
          )}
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
