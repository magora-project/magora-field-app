import { type ComponentRef, useRef, useState } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { validateHandle } from '../data/listener';
import type { ClaimProblem } from '../place/useFollow';
import { fontFamily } from '../theme/fonts';
import { colors as themes } from '../theme/tokens';
import { useColors } from '../theme/useColors';
import { Button } from './Button';

const TITLE = 'Pick a handle to follow places';

// Everything that claiming makes public, checked against the portal at the pin: its two public
// views of Listens and its journal page (src/pages/JournalPage.jsx), and `follows_public`, which
// is off for a new handle (20260710_journal_follows.sql).
const CONSENT = [
  'Your handle is public. It goes on every Listen you post, and on those you have already posted.',
  'On the Magora portal it gets a page with those Listens, a map of where they were made, and any listening posts you own.',
  'A follow adds to the public count of followers of a place. That it was you is not shown, unless you turn that on in the portal.',
  'This app cannot change or remove a handle once you claim it.',
];

const PROBLEMS: Record<ClaimProblem, string> = {
  taken: 'That handle is already taken. Try another.',
  'not-allowed': 'That handle is not allowed. Try another.',
  unsure: 'Magora could not tell whether that worked. Check your connection, then try again.',
  unreachable: 'Your handle could not be claimed. Check your connection, then try again.',
  refused: 'Your handle could not be claimed. Magora had a problem. Try again in a while.',
};

type Props = {
  /** Claims a handle that passes validateHandle. Resolves to what is wrong with it, or null. */
  onClaim: (handle: string) => Promise<ClaimProblem | null>;
  onClose: () => void;
  /** Something is being sent: it can be neither left nor sent again. */
  busy: boolean;
};

/** Asks for the handle that following needs. Mount it to open it. */
export function ClaimHandleSheet({ onClaim, onClose, busy }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [typed, setTyped] = useState('');
  const [message, setMessage] = useState('');
  const title = useRef<ComponentRef<typeof View>>(null);

  function show(text: string) {
    setMessage(text);
    // VoiceOver ignores the live region that announces it elsewhere.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
  }

  async function submit() {
    if (busy) return;
    // As the portal does before it checks one.
    const handle = typed.toLowerCase().trim();
    const wrong = validateHandle(handle);
    if (wrong) return show(wrong);
    setMessage('');
    const problem = await onClaim(handle);
    if (problem) show(PROBLEMS[problem]);
  }

  const text = [styles.text, { color: colors.text }];
  return (
    <Modal
      transparent
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      accessibilityLabel={TITLE}
      onRequestClose={onClose}
      // A browser moves the focus to the title by itself.
      onShow={() => {
        if (Platform.OS !== 'web' && title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
      }}>
      <View style={[StyleSheet.absoluteFill, styles.shade]} />
      <KeyboardAvoidingView behavior="padding" style={[styles.space, { paddingTop: insets.top }]}>
        <View
          testID="claim sheet"
          style={[
            styles.sheet,
            { backgroundColor: colors.background, paddingLeft: insets.left + 24, paddingRight: insets.right + 24, paddingBottom: insets.bottom + 16 },
          ]}>
          {/* Only the text scrolls, so that the buttons stay in sight above the keyboard. */}
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.content}>
            <View ref={title} accessible accessibilityRole="header" aria-level={1} tabIndex={-1} style={styles.noOutline}>
              <Text style={[styles.title, { color: colors.text }]}>{TITLE}</Text>
            </View>
            <View style={styles.field}>
              <Text style={text}>Handle</Text>
              <TextInput
                accessibilityLabel="Handle"
                accessibilityHint="3 to 24 lowercase letters, numbers, or underscores"
                value={typed}
                onChangeText={(next) => {
                  // What is being sent stays, so that an error is about what is shown. Not `editable`, which would lose the focus.
                  if (busy) return;
                  setTyped(next);
                  setMessage('');
                }}
                onSubmitEditing={submit}
                returnKeyType="done"
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                autoComplete="off"
                style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.primary }]}
              />
              {message ? (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
                  {message}
                </Text>
              ) : null}
            </View>
            {CONSENT.map((line) => (
              <Text key={line} style={text}>
                {line}
              </Text>
            ))}
          </ScrollView>
          <Button primary label="Claim handle and follow" waiting={busy} onPress={submit} />
          <Button label="Not now" waiting={busy} onPress={onClose} />
        </View>
      </KeyboardAvoidingView>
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
  field: { gap: 8 },
  input: { fontFamily: fontFamily.body, fontSize: 18, minHeight: 48, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12 },
});
