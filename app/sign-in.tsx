import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { safeNext, sendCode, verifyCode } from '../src/lib/auth';
import { fontFamily } from '../src/theme/fonts';
import { useColors } from '../src/theme/useColors';

// What the person can do about a failure. The server's own text is never shown.
function messageFor(error: unknown): string {
  const { code, status, name } = error as { code?: string; status?: number; name?: string };
  if (code === 'otp_expired') return 'That code is wrong or has expired. Check it, or get a new one.';
  if (status === 429 || /^over_.*_rate_limit$/.test(code ?? '')) return 'Too many tries. Wait a minute, then try again.';
  if (code === 'validation_failed' || code === 'email_address_invalid') return 'Check the email address.';
  if (name === 'AuthRetryableFetchError' && status === 0) return 'Cannot connect. Check your connection, then try again.';
  return 'Something went wrong. Try again.';
}

export default function SignIn() {
  const { next } = useLocalSearchParams<{ next?: string | string[] }>();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  // The address a code was sent to; null on the email step.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  // State updates too late to stop a second tap.
  const inFlight = useRef(false);
  const onScreen = useRef(true);

  useFocusEffect(
    useCallback(() => {
      onScreen.current = true;
      return () => {
        onScreen.current = false;
      };
    }, []),
  );

  function show(text: string) {
    setMessage(text);
    // VoiceOver ignores the live region that announces the message elsewhere.
    if (Platform.OS === 'ios' && onScreen.current) AccessibilityInfo.announceForAccessibility(text);
  }

  // `request` returns true when it has left the screen, which keeps it locked.
  async function run(request: () => Promise<boolean>) {
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (await request()) return;
    } catch (error) {
      show(messageFor(error));
    }
    inFlight.current = false;
    setBusy(false);
  }

  function submit() {
    if (inFlight.current) return;
    if (sentTo === null) {
      const address = email.trim();
      if (!address) return show('Enter your email address.');
      run(async () => {
        await sendCode(address);
        setSentTo(address);
        return false;
      });
    } else {
      const token = code.replace(/\s/g, '');
      if (!token) return show('Enter the code from the email.');
      run(async () => {
        await verifyCode(sentTo, token);
        if (!onScreen.current) return false;
        // Back to the tabs underneath, as they were; with none there, replace this screen.
        router.dismissTo(safeNext(next) as Href);
        return true;
      });
    }
  }

  function changeEmail() {
    setSentTo(null);
    setCode('');
    setMessage('');
  }

  function leave() {
    if (router.canGoBack()) router.back();
    else router.replace('/today');
  }

  const textColor = { color: colors.text };
  const inputStyle = [styles.input, textColor, { backgroundColor: colors.surface, borderColor: colors.primary }];
  const link = (label: string, onPress: () => void) => (
    <Pressable accessibilityRole="link" disabled={busy} onPress={onPress} style={styles.link}>
      <Text style={[styles.text, { color: colors.link }]}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
          paddingLeft: insets.left + 24,
          paddingRight: insets.right + 24,
        },
      ]}>
      <Text accessibilityRole="header" style={[styles.title, textColor]}>
        Sign in
      </Text>
      {sentTo === null ? (
        <View style={styles.field}>
          <Text style={[styles.text, textColor]}>Email</Text>
          <TextInput
            key="email"
            accessibilityLabel="Email"
            value={email}
            onChangeText={setEmail}
            onSubmitEditing={submit}
            returnKeyType="send"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            style={inputStyle}
          />
        </View>
      ) : (
        <View style={styles.field}>
          <Text style={[styles.text, textColor]}>We sent a code to {sentTo}.</Text>
          <Text style={[styles.text, textColor]}>Code</Text>
          <TextInput
            key="code"
            autoFocus
            accessibilityLabel="Code"
            value={code}
            onChangeText={setCode}
            onSubmitEditing={submit}
            returnKeyType="done"
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            style={inputStyle}
          />
        </View>
      )}
      {message ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
          {message}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={submit}
        style={[styles.button, { backgroundColor: colors.primary }, busy && styles.busy]}>
        <Text style={[styles.buttonLabel, { color: colors.background }]}>{sentTo === null ? 'Send code' : 'Sign in'}</Text>
      </Pressable>
      {sentTo === null ? null : link('Change email or get a new code', changeEmail)}
      {link('Not now', leave)}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: 16 },
  title: { fontFamily: fontFamily.display, fontSize: 32, textTransform: 'uppercase' },
  text: { fontFamily: fontFamily.body, fontSize: 16 },
  field: { gap: 8 },
  input: { fontFamily: fontFamily.body, fontSize: 18, minHeight: 48, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12 },
  button: { minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  busy: { opacity: 0.6 },
  buttonLabel: { fontFamily: fontFamily.body, fontSize: 16, fontWeight: '700' },
  link: { minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
