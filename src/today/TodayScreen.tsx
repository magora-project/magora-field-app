import { Link, router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import type { ReadProblem } from '../data/read';
import type { Feed, FeedItem } from '../data/today';
import { useAnnounce } from '../lib/useAnnounce';
import { ago, listenLine, listenTitle } from '../map/words';
import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';
import { type TodayProblem, useToday } from './useToday';

const WHAT_TO_DO: Record<ReadProblem, string> = {
  unreachable: 'Check your connection, then try again.',
  refused: 'Magora had a problem. Try again in a while.',
};

const loadProblem = (problem: TodayProblem) =>
  problem === 'session-unread'
    ? 'Your sign-in could not be checked. Check your connection, then try again.'
    : `Today could not be loaded. ${WHAT_TO_DO[problem]}`;

/** Over the last 7 days, as the heading says. */
function times({ count, atLeast, at }: FeedItem & { kind: 'heard' }, now: number): string {
  const often = count === 1 ? 'once' : `${count} times`;
  return `${atLeast ? 'at least ' : ''}${often}, ${count > 1 || atLeast ? 'last ' : ''}${ago(at, now)}`;
}

/** What the end of the list is the end of. `old`: a later try failed, and none has worked since. */
function endLine({ of, mayMiss, missing }: Feed, old: boolean): string {
  if (old) return 'That is the end of what was loaded before.';
  if (missing) return 'That is the end for now. Some Listens may be missing.';
  if (mayMiss) return 'That is the end for now. These are only the newest: there may be more.';
  return of === 'followed' ? 'That is the end of the last 7 days.' : 'That is the end. There are no older Listens to show.';
}

function Row({ item, now }: { item: FeedItem; now: number }) {
  const colors = useColors();
  const look = [styles.row, { backgroundColor: colors.surface, borderColor: colors.muted }];
  const line = [styles.text, { color: colors.text }];
  // It has no page, so it must not look as if it opens one.
  if (item.kind === 'listen') {
    return (
      <View accessible style={look}>
        <Text style={[styles.name, { color: colors.text }]}>{listenTitle(item)}</Text>
        <Text style={line}>{listenLine(item, now)}</Text>
      </View>
    );
  }
  const { species, placeId, placeName } = item;
  return (
    <Link asChild href={{ pathname: '/place/[id]', params: { id: placeId } }}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${species} at ${placeName}, ${times(item, now)}`}
        style={StyleSheet.flatten(look)}>
        <Text style={[styles.name, { color: colors.link }]}>{species}</Text>
        <Text style={line}>
          {placeName} · {times(item, now)}
        </Text>
      </Pressable>
    </Link>
  );
}

/** The first screen: who was heard lately. It ends, and asks for nothing. */
export function TodayScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { feed, signedIn, busy, problem, old, now, reload } = useToday();
  const items = feed?.items ?? [];

  let wrong = '';
  if (problem) wrong = loadProblem(problem) + (items.length ? ' What is shown may be old.' : '');
  else if (feed?.missing && !busy) wrong = `Some Listens may be missing. ${WHAT_TO_DO[feed.missing]}`;

  const heading = feed ? (feed.of === 'followed' ? 'Places you follow, last 7 days' : 'Newest Listens, from anyone') : '';
  // Said only of a feed that was just read: an older answer proves nothing about now.
  const quiet = !items.length && !busy && !wrong && !feed?.mayMiss;
  let line = '';
  // With a good list on the screen, reading it again needs no word.
  if (busy && !wrong && (!items.length || old || feed?.missing)) line = 'Looking…';
  else if (!items.length && !wrong) {
    if (quiet) line = 'Quiet so far. Follow a place, or go listen to yours.';
    else line = 'None of the newest has a voice to show. There may be older ones that do.';
  }
  // True also of an old answer, after a first follow that has not been read yet.
  const hint =
    signedIn && feed?.of === 'everyone' && items.length
      ? 'These are from everyone, not from places you follow. To see a place here, open it from the map and follow it.'
      : '';
  useAnnounce([wrong, heading && `${heading}.`, hint, line].filter(Boolean).join(' '));

  const text = [styles.text, { color: colors.text }];
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 24, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 },
      ]}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
        Today
      </Text>
      {wrong ? (
        <>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
            {wrong}
          </Text>
          <View style={styles.buttons}>
            <Button label="Try again" onPress={reload} />
          </View>
        </>
      ) : null}
      <View accessibilityLiveRegion="polite" style={styles.status}>
        {heading ? (
          <Text accessibilityRole="header" aria-level={2} style={[styles.heading, { color: colors.text }]}>
            {heading}
          </Text>
        ) : null}
        {hint ? <Text style={text}>{hint}</Text> : null}
        {line ? <Text style={text}>{line}</Text> : null}
      </View>
      {quiet || hint ? (
        <View style={styles.buttons}>
          <Button label="Open the map" onPress={() => router.navigate('/map')} />
          {quiet ? <Button label="Go listen" onPress={() => router.navigate('/listen')} /> : null}
        </View>
      ) : null}
      {items.map((item) => (
        <Row key={item.key} item={item} now={now} />
      ))}
      {feed && items.length ? <Text style={text}>{endLine(feed, old)}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: 8, paddingBottom: 32 },
  title: { fontFamily: fontFamily.display, fontSize: 32, textTransform: 'uppercase' },
  status: { gap: 8 },
  heading: { fontFamily: fontFamily.body, fontSize: 18, lineHeight: 24, fontWeight: '700', paddingTop: 8 },
  text: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { minHeight: 48, borderRadius: 8, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  name: { fontFamily: fontFamily.body, fontSize: 16, fontWeight: '700' },
});
