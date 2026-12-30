import { router, useIsFocused } from 'expo-router';
import { type ComponentRef, type ReactNode, useEffect, useRef } from 'react';
import { AccessibilityInfo, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { ClaimHandleSheet } from '../components/ClaimHandleSheet';
import type { Detection } from '../data/place';
import type { ReadProblem } from '../data/read';
import { useAnnounce } from '../lib/useAnnounce';
import { ago, placeLine } from '../map/words';
import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';
import { type FollowProblem, useFollow } from './useFollow';
import { type PlaceProblem, usePlace } from './usePlace';

export const WHAT_TO_DO: Record<ReadProblem, string> = {
  unreachable: 'Check your connection, then try again.',
  refused: 'Magora had a problem. Try again in a while.',
};

const loadProblem = (problem: PlaceProblem) =>
  problem === 'not-found'
    ? 'Magora has no place at this link. It may have been removed.'
    : `This place could not be loaded. ${WHAT_TO_DO[problem]}`;

function followProblem(problem: FollowProblem): string {
  switch (problem.what) {
    case 'session-unread':
      return 'Your sign-in could not be checked. Check your connection, then try again.';
    case 'switched':
      return 'Your sign-in has changed. Try again.';
    case 'unknown':
      return `Magora could not check whether you follow this place. ${WHAT_TO_DO[problem.why]}`;
    default: {
      const state = problem.what === 'not-followed' ? 'You do not follow this place yet' : 'You still follow this place';
      return `${state}: ${problem.why === 'unreachable' ? 'check your connection, then try again.' : WHAT_TO_DO.refused}`;
    }
  }
}

const times = (count: number) => (count === 1 ? 'Once' : `${count} times`);

/** Each voice once, when it was last heard. As the portal does. */
const lastOfEach = (detections: Detection[]) =>
  detections.filter((one, i) => detections.findIndex(({ species }) => species === one.species) === i);

function leave() {
  if (router.canGoBack()) router.back();
  // Opened by a link.
  else router.replace('/map');
}

function Page({ children }: { children: ReactNode }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 32,
          paddingLeft: insets.left + 24,
          paddingRight: insets.right + 24,
        },
      ]}>
      <View style={styles.back}>
        <Button label="Back" onPress={leave} />
      </View>
      {children}
    </ScrollView>
  );
}

function Problem({ children }: { children: string }) {
  const colors = useColors();
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
      {children}
    </Text>
  );
}

function Heading({ children }: { children: string }) {
  const colors = useColors();
  return (
    <Text accessibilityRole="header" aria-level={2} style={[styles.heading, { color: colors.text }]}>
      {children}
    </Text>
  );
}

function Voices({ rows, empty }: { rows: { species: string; said: string }[]; empty: string }) {
  const colors = useColors();
  if (!rows.length) return <Text style={[styles.text, { color: colors.text }]}>{empty}</Text>;
  return (
    <View style={styles.voices}>
      {rows.map(({ species, said }) => (
        <View key={species} accessible style={[styles.voice, { backgroundColor: colors.surface, borderColor: colors.muted }]}>
          <Text style={[styles.name, { color: colors.text }]}>{species}</Text>
          <Text style={[styles.text, { color: colors.text }]}>{said}</Text>
        </View>
      ))}
    </View>
  );
}

function Nowhere({ children }: { children: string }) {
  useAnnounce(children);
  return (
    <Page>
      <Problem>{children}</Problem>
      <Button label="Open the map" onPress={() => router.dismissTo('/map')} />
    </Page>
  );
}

/** For a link whose id cannot be one. */
export const NotAPlace = () => <Nowhere>This link does not lead to a place. Look for the place on the map.</Nowhere>;

function Follow({ id, reloadPlace }: { id: string; reloadPlace: () => void }) {
  const colors = useColors();
  const { following, problem, handle, stopped, busy, claiming, toggle, checkAgain, claim, closeClaim } = useFollow(id, reloadPlace);

  const lines = [
    handle ? `Your handle is @${handle}.` : null,
    following ? 'You follow this place.' : null,
    stopped ? 'You no longer follow this place.' : null,
  ].filter((line) => line !== null);
  const wrong = problem ? followProblem(problem) : null;
  // Not from under the sheet, which has its own.
  useAnnounce(claiming ? '' : [...lines, wrong].filter(Boolean).join(' '));

  // Back to where the sheet was opened from. A browser does this by itself.
  const button = useRef<ComponentRef<typeof View>>(null);
  const wasClaiming = useRef(false);
  const inFront = useIsFocused();
  useEffect(() => {
    if (wasClaiming.current && !claiming && inFront && Platform.OS !== 'web' && button.current) {
      AccessibilityInfo.sendAccessibilityEvent(button.current, 'focus');
    }
    wasClaiming.current = claiming;
  }, [claiming, inFront]);

  return (
    <View style={styles.follow}>
      <View accessibilityLiveRegion="polite">
        {lines.map((line) => (
          <Text key={line} style={[styles.text, { color: colors.text }]}>
            {line}
          </Text>
        ))}
      </View>
      {wrong ? <Problem>{wrong}</Problem> : null}
      {problem?.what === 'unknown' ? (
        <Button label="Check again" onPress={checkAgain} />
      ) : (
        <Button
          ref={button}
          primary={!following}
          label={following ? 'Stop following' : 'Follow this place'}
          waiting={busy || following === null}
          onPress={toggle}
        />
      )}
      {claiming ? <ClaimHandleSheet onClaim={claim} onClose={closeClaim} busy={busy} /> : null}
    </View>
  );
}

/** What a place is, who was heard there, and following it. Only following needs an account. */
export function PlaceScreen({ id }: { id: string }) {
  const colors = useColors();
  const { notice, isToday, problem, reload } = usePlace(id);
  const wrong = problem ? loadProblem(problem) + (notice ? ' What is shown may be old.' : '') : '';
  // `Nowhere` says it itself.
  useAnnounce(problem === 'not-found' ? '' : wrong);

  if (problem === 'not-found') return <Nowhere>{loadProblem(problem)}</Nowhere>;
  const alert = wrong ? (
    <>
      <Problem>{wrong}</Problem>
      <Button label="Try again" onPress={reload} />
    </>
  ) : null;
  if (!notice) {
    return (
      <Page>
        {alert ?? (
          <Text accessibilityLiveRegion="polite" style={[styles.text, { color: colors.text }]}>
            Looking…
          </Text>
        )}
      </Page>
    );
  }

  const { node, heardToday, recentDetections } = notice;
  return (
    <Page>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
        {node.name}
      </Text>
      <Text style={[styles.text, { color: colors.text }]}>{placeLine(node)}</Text>
      {alert}
      <Follow id={id} reloadPlace={reload} />
      <Heading>Heard today</Heading>
      <Voices
        // Yesterday's count is never shown as today's.
        rows={isToday ? heardToday.map(({ species, count }) => ({ species, said: times(count) })) : []}
        empty={isToday ? 'No voices named here yet today.' : problem ? 'Not loaded.' : 'Counting…'}
      />
      <Heading>Last heard</Heading>
      <Voices
        rows={lastOfEach(recentDetections).map(({ species, detected_at }) => ({ species, said: ago(detected_at) }))}
        empty="No recent voices to show."
      />
    </Page>
  );
}

const styles = StyleSheet.create({
  content: { gap: 16 },
  back: { alignItems: 'flex-start' },
  title: { fontFamily: fontFamily.display, fontSize: 32, textTransform: 'uppercase' },
  heading: { fontFamily: fontFamily.body, fontSize: 18, fontWeight: '700', paddingTop: 8 },
  text: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22 },
  follow: { gap: 12 },
  voices: { gap: 8 },
  voice: {
    minHeight: 48,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 16,
  },
  name: { fontFamily: fontFamily.body, fontSize: 16, fontWeight: '700', flexShrink: 1 },
});
