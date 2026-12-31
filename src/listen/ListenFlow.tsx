import { type ReactNode, useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';
import { ACCOUNT_PROBLEMS, consentLines, DELETED_LINE, NOT_DISCARDED_LINE, POSTED_LINE } from './consent';
import { MIN_MS } from './recorderMachine';
import { type ActionProblem, type Step, useListenFlow } from './useListenFlow';

/** `id`: tells actions apart within a step, for one whose label changes. */
type Action = { id?: string; label: string; onPress: () => void | Promise<void>; disabled?: boolean };

// A second tap, or a tap meant for the screen before, must not reach what replaced it:
// that could post or discard a take.
const SECOND_TAP_MS = 500;

/** What a step says and offers. The first action is the main one. */
type Face = { title: string; lines?: string[]; problem?: string; waiting?: boolean; body?: ReactNode; actions?: Action[] };

type Flow = ReturnType<typeof useListenFlow>;

const inBrowser = () => Platform.OS === 'web';

function readyProblem(problem: Extract<Step, { at: 'ready' }>['problem']): string | undefined {
  switch (problem) {
    case 'too-short':
      return "That take was under 15 seconds, too short to hear who's here, so it was not kept.";
    case 'permission-denied':
      return inBrowser()
        ? "Magora needs the microphone to listen. Allow it for this site in your browser's settings, then start again."
        : 'Magora needs the microphone to listen. Start again, and allow it when asked.';
    case 'permission-blocked':
      return inBrowser()
        ? "The microphone is blocked. Allow it for this site in your browser's settings, then start again."
        : 'The microphone is turned off for Magora. Allow it in Settings, then start again.';
    case 'start-failed':
      return 'Recording could not start. End any call or other recording, then start again.';
    case 'take-lost':
      return 'That take could not be saved, so it is gone. Check that there is free storage, then start again.';
  }
}

const ACTION_PROBLEMS: Record<ActionProblem, string> = {
  ...ACCOUNT_PROBLEMS,
  'maybe-posted': 'We could not confirm the post, so it may be on the map. Post again to be sure, or discard it.',
  'not-discarded': 'We could not confirm that it was discarded. Check your connection, then try again.',
};

function heading(voices: number): string {
  // The contract gives no place name, and a guessed one could be wrong.
  if (voices === 0) return 'No voices we could name at this spot';
  return `${voices} ${voices === 1 ? 'voice' : 'voices'} at this spot`;
}

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function Meter({ elapsedMs, level }: { elapsedMs: number; level: number }) {
  const colors = useColors();
  return (
    <View style={styles.meter}>
      <View style={[styles.ring, { borderColor: colors.live, borderWidth: 4 + Math.round(level * 24) }]}>
        <Text accessibilityRole="timer" style={[styles.clock, { color: colors.text }]}>
          {clock(elapsedMs)}
        </Text>
      </View>
    </View>
  );
}

function Voices({ step }: { step: Extract<Step, { at: 'result' }> }) {
  const colors = useColors();
  return (
    <View style={styles.voices}>
      {step.voices.map((voice) => (
        <View key={voice.common_name} style={[styles.voice, { backgroundColor: colors.surface }]}>
          <Text style={[styles.name, { color: colors.text }]}>{voice.common_name}</Text>
          <Text style={[styles.science, { color: colors.text }]}>{voice.scientific_name}</Text>
        </View>
      ))}
      {step.insight ? <Text style={[styles.text, { color: colors.text }]}>{step.insight}</Text> : null}
    </View>
  );
}

function faceOf(flow: Flow): Face {
  const { step } = flow;
  const problem = flow.actionProblem ? ACTION_PROBLEMS[flow.actionProblem] : undefined;
  const openSettings: Action = { label: 'Open Settings', onPress: () => Linking.openSettings().catch(() => {}) };
  const signIn: Action = { label: 'Sign in', onPress: flow.signIn };
  const listenAgain: Action = { label: 'Listen again', onPress: flow.leave };
  const discard: Action = { id: 'discard', label: flow.acting === 'discarding' ? 'Discarding…' : 'Discard', onPress: flow.discard };
  const signInFor = (why: ActionProblem | null) => (['signed-out', 'wrong-account', 'session-unread'].includes(why ?? '') ? [signIn] : []);
  const askSignIn = signInFor(flow.actionProblem);

  switch (step.at) {
    case 'ready': {
      const start: Action = { label: 'Start listening', onPress: flow.start };
      return {
        title: 'Listen',
        lines: ['Hold still and record this place for 15 seconds to 5 minutes. Magora tells you who is here.'],
        problem: readyProblem(step.problem),
        actions: step.problem === 'permission-blocked' && !inBrowser() ? [start, openSettings] : [start],
      };
    }
    case 'starting':
      return {
        title: 'Listen',
        actions: [
          { label: 'Starting…', onPress: flow.start, disabled: true },
          { label: 'Cancel', onPress: flow.cancelStart },
        ],
      };
    case 'recording':
      return {
        title: 'Listening',
        lines: [
          step.elapsedMs < MIN_MS
            ? 'Before 15 seconds there is too little to hear, and stopping keeps nothing.'
            : 'Stop when you like. It stops by itself at 5 minutes.',
        ],
        body: <Meter elapsedMs={step.elapsedMs} level={step.level} />,
        actions: [{ label: 'Stop', onPress: flow.stop }],
      };
    case 'saving':
      return { title: 'Saving your take', waiting: true };
    case 'locating':
      return {
        title: 'Finding this spot',
        lines: ['Where you are tells Magora who could be here.'],
        waiting: true,
        actions: [discard],
      };
    case 'needs-location': {
      const lines = ["Magora needs this spot's location to hear who's here."];
      // The position is read now, not when the take was made.
      if (step.why === 'moved-on') {
        return {
          title: 'Are you still where you recorded this?',
          lines: [
            "The take is placed where you are now, and that is how Magora works out who's here. If you have moved on, discard it.",
          ],
          actions: [{ label: 'Yes, I am still here', onPress: flow.stillHere }, discard],
        };
      }
      const stay = 'Do it before you move on: the take is placed where you are then.';
      if (step.why === 'not-found') {
        return {
          title: 'Where is this?',
          lines: [...lines, `Check that location is turned on, and precise. ${stay}`],
          problem: 'Your location could not be found.',
          actions: [{ label: 'Try again', onPress: flow.retry }, discard],
        };
      }
      const allow: Action = { label: 'Allow location', onPress: flow.retry };
      if (step.why === 'blocked') {
        return {
          title: 'Where is this?',
          lines: [...lines, `Location is turned off for Magora. Allow it in Settings, then come back. ${stay}`],
          actions: [openSettings, allow, discard],
        };
      }
      const how = inBrowser() ? "If nothing asks you, allow it for this site in your browser's settings. " : '';
      return { title: 'Where is this?', lines: [...lines, how + stay], actions: [allow, discard] };
    }
    case 'needs-sign-in':
      return {
        title: "Sign in to hear who's here",
        lines: ['Your take is kept while you sign in. Keep Magora open.'],
        problem: step.wrongAccount ? 'This take was recorded with another account. Sign in with that one to send it.' : undefined,
        actions: [signIn, discard],
      };
    case 'sending':
      return {
        title: 'Sending',
        lines: ['Keep Magora open until your take is sent. You can look at the other tabs.'],
        waiting: true,
      };
    case 'send-failed':
      return step.why === 'no-audio'
        ? {
            title: 'Not sent',
            problem: 'The recording is empty or missing, so it cannot be sent. You can only discard it.',
            actions: [discard],
          }
        : {
            title: 'Not sent',
            lines: ['It is kept as long as Magora stays open.'],
            problem: 'Your take could not be sent. Check your connection, then try again.',
            actions: [{ label: 'Try again', onPress: flow.retry }, discard],
          };
    case 'hearing':
      return {
        title: 'Working out who is here',
        lines: ['Your take is sent. This can take a few minutes, and you can look at the other tabs.'],
        waiting: true,
      };
    case 'still-hearing':
      return {
        title: "Still listening — we'll keep checking",
        lines: [
          `The result shows here if you leave this open. Your Listen is saved in your account and ${flow.maybePublic ? 'may be' : 'is not'} on the map.`,
        ],
        // That one asks to post again, which cannot be done here.
        problem: flow.actionProblem === 'maybe-posted' ? undefined : problem,
        actions: [listenAgain, ...askSignIn, discard],
      };
    case 'not-heard':
      return {
        title: 'We could not hear this one',
        lines: ['Something went wrong while working out who is here. Nothing was posted.'],
        problem: flow.actionProblem === 'maybe-posted' ? undefined : problem,
        actions: [listenAgain, ...askSignIn, discard],
      };
    case 'result': {
      const body = <Voices step={step} />;
      if (!step.voices.length) {
        return {
          title: heading(0),
          lines: ['There is nothing to post. A longer take, or one closer to the sound, can help.'],
          problem,
          actions: [listenAgain, ...askSignIn, discard],
        };
      }
      return {
        title: heading(step.voices.length),
        body,
        lines: consentLines(step.accuracyM),
        problem,
        actions: [
          { id: 'post', label: flow.acting === 'posting' ? 'Posting…' : 'Post to the map', onPress: flow.post },
          ...askSignIn,
          flow.maybePublic ? listenAgain : { label: 'Keep it private', onPress: flow.leave },
          discard,
        ],
      };
    }
    case 'posted': {
      // Not from here, and it stays.
      if (flow.discardProblem === 'posted') return { title: 'Posted', lines: [NOT_DISCARDED_LINE], actions: [listenAgain] };
      // Only of a discard that the news of the post overtook, after this screen had said that it may
      // be on the map. No other problem matters any more.
      const why = flow.discardProblem && (flow.actionProblem ?? flow.discardProblem);
      return {
        title: 'Posted',
        lines: [POSTED_LINE],
        problem: why ? ACTION_PROBLEMS[why] : undefined,
        actions: why || flow.acting === 'discarding' ? [listenAgain, ...signInFor(why), discard] : [listenAgain],
      };
    }
    case 'discarded':
      return {
        title: 'Discarded',
        lines: [
          {
            'never-sent': 'The recording is deleted.',
            deleted: DELETED_LINE,
            // True whatever came of it, also when it is posted from the Journal later, or when
            // another account is signed in, whose Journal would not have it.
            'maybe-sent':
              'The recording is deleted here, but part of the send may have worked. Your Journal, in the account you recorded this with, shows whether this Listen is still there and whether it is posted. Its recording may also still be on the server.',
          }[step.left],
        ],
        actions: [listenAgain],
      };
  }
}

/**
 * The Listen loop. Keep it mounted, also through sign-in: a take that is not sent yet
 * lives only here.
 */
export function ListenFlow() {
  const flow = useListenFlow();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { title, lines = [], problem, waiting, body, actions = [] } = faceOf(flow);

  // One step can have several screens, and buttons can come and go within one.
  const { at } = flow.step;
  const shown = [at, title, ...actions.map(({ id, label }) => id ?? label)].join('|');
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setReady(shown), SECOND_TAP_MS);
    return () => {
      clearTimeout(timer);
      // So that coming straight back to this screen waits again.
      setReady(null);
    };
  }, [shown]);

  // VoiceOver ignores the live region that announces these elsewhere.
  const said = [title, problem, ...lines].filter(Boolean).join('. ');
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(said);
  }, [said]);

  const text = [styles.text, { color: colors.text }];
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 24, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 },
      ]}>
      <View accessibilityLiveRegion="polite">
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
          {title}
        </Text>
      </View>
      {body}
      {waiting ? (
        <ActivityIndicator accessible accessibilityRole="progressbar" accessibilityLabel={title} size="large" color={colors.live} />
      ) : null}
      {problem ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
          {problem}
        </Text>
      ) : null}
      <View accessibilityLiveRegion="polite" style={styles.lines}>
        {lines.map((line) => (
          <Text key={line} style={text}>
            {line}
          </Text>
        ))}
      </View>
      <View style={styles.actions}>
        {actions.map(({ id, label, onPress, disabled }, i) => {
          const off = disabled || flow.acting !== null;
          return (
            <Pressable
              // Never by position: focus would carry over from another step's button.
              key={`${at} ${id ?? label}`}
              accessibilityRole="button"
              disabled={off || ready !== shown}
              onPress={() => void onPress()}
              style={[
                styles.button,
                { borderColor: colors.primary },
                i === 0 && { backgroundColor: colors.primary },
                off && styles.off,
              ]}>
              <Text style={[styles.label, { color: i === 0 ? colors.background : colors.text }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: 20, paddingBottom: 32 },
  title: { fontFamily: fontFamily.display, fontSize: 32, textTransform: 'uppercase' },
  text: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 24 },
  lines: { gap: 12 },
  meter: { alignItems: 'center', paddingVertical: 24 },
  ring: { width: 220, height: 220, borderRadius: 110, alignItems: 'center', justifyContent: 'center' },
  clock: { fontFamily: fontFamily.mono, fontSize: 40 },
  voices: { gap: 12 },
  voice: { borderRadius: 8, padding: 16, gap: 4 },
  name: { fontFamily: fontFamily.body, fontSize: 20, fontWeight: '700' },
  science: { fontFamily: fontFamily.body, fontSize: 16 },
  actions: { gap: 12 },
  button: { minHeight: 48, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.6 },
  label: { fontFamily: fontFamily.body, fontSize: 16, fontWeight: '700' },
});
