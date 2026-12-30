import { router } from 'expo-router';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { requireSession } from '../lib/auth';
import { useAnnounce } from '../lib/useAnnounce';
import { PlaceLink } from '../map/MapList';
import { WHAT_TO_DO } from '../place/PlaceScreen';
import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';
import { type PlacesProblem, usePlaces } from './usePlaces';

const loadProblem = (problem: PlacesProblem) =>
  problem === 'session-unread'
    ? 'Your sign-in could not be checked. Check your connection, then try again.'
    : `Your places could not be loaded. ${WHAT_TO_DO[problem]}`;

/** The places the person follows, each opening its page, where they can stop. */
export function PlacesScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { places, signedOut, busy, problem, old, reload } = usePlaces();
  const rows = places ?? [];

  // `old`: the last try that ended failed, so what was read before it may no longer be so.
  const mark = old && rows.length ? ' What is shown may be old.' : '';
  const wrong = problem ? loadProblem(problem) + mark : '';
  const askSignIn = signedOut && !old;
  // Not while it is read again: a follow just made may be missing from the last answer.
  const none = places?.length === 0 && !busy && !old;
  let line = '';
  if (askSignIn) line = 'Follow a place and it will be here.';
  else if (none) line = 'You do not follow a place yet.';
  // With a good list on the screen, reading it again needs no word.
  else if (busy && !wrong && (old || !rows.length)) line = `Looking…${mark}`;
  else if (!wrong) line = `You follow ${rows.length} ${rows.length === 1 ? 'place' : 'places'}.`;
  // The count stays on the screen while it is read again, but it is said only once it is sure.
  const unsure = busy && !old && rows.length > 0;
  useAnnounce(unsure ? '' : [wrong, line].filter(Boolean).join(' '));

  return (
    <FlatList
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 24, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 },
      ]}
      data={rows}
      keyExtractor={({ id }) => id}
      renderItem={({ item }) => <PlaceLink place={item} />}
      ListHeaderComponent={
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            Places
          </Text>
          {wrong ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
              {wrong}
            </Text>
          ) : null}
          <View accessibilityLiveRegion="polite">
            {line ? <Text style={[styles.text, { color: colors.text }]}>{line}</Text> : null}
          </View>
          <View style={styles.buttons}>
            {wrong ? <Button label="Try again" onPress={reload} /> : null}
            {askSignIn ? <Button primary label="Sign in" onPress={() => requireSession('/places')} /> : null}
            {askSignIn || none ? <Button label="Open the map" onPress={() => router.navigate('/map')} /> : null}
          </View>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  content: { gap: 8, paddingBottom: 32 },
  header: { gap: 8 },
  title: { fontFamily: fontFamily.display, fontSize: 32, textTransform: 'uppercase' },
  text: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
