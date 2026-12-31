import { router, useIsFocused } from 'expo-router';
import { type ComponentRef, type Ref, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { JOURNAL_LIMIT } from '../data/journal';
import { requireSession } from '../lib/auth';
import { moveFocus } from '../lib/moveFocus';
import { useAnnounce } from '../lib/useAnnounce';
import { ago } from '../map/words';
import { WHAT_TO_DO } from '../place/PlaceScreen';
import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';
import { DiscardSheet } from './DiscardSheet';
import { PostSheet } from './PostSheet';
import { type Acting, type JournalProblem, type OwnListen, useJournal } from './useJournal';
import { canDiscard, canPost, stateLine, titleOf } from './words';

const loadProblem = (problem: JournalProblem) =>
  problem === 'session-unread'
    ? 'Your sign-in could not be checked. Check your connection, then try again.'
    : `Your Listens could not be loaded. ${WHAT_TO_DO[problem]}`;

type Target = ComponentRef<typeof View>;
type RowProps = {
  listen: OwnListen;
  now: number;
  /** The one being posted or discarded, this or another. */
  acting: Acting | null;
  onPost: () => void;
  onDiscard: () => void;
  /** Its text, and its buttons if it has them. Only for the one last asked about, and what was asked. */
  words?: Ref<Target>;
  post?: Ref<Target>;
  discard?: Ref<Target>;
};

function Row({ listen, now, acting, onPost, onDiscard, words, post, discard }: RowProps) {
  const colors = useColors();
  const title = titleOf(listen);
  const when = ago(listen.detected_at, now);
  const line = [styles.text, { color: colors.text }];
  const own = acting?.id === listen.id ? acting.kind : null;
  const waiting = acting !== null;
  let state = stateLine(listen);
  if (own) state = own === 'post' ? 'Posting…' : 'Discarding…';
  return (
    <View style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.muted }]}>
      <View ref={words} accessible tabIndex={-1} style={styles.words}>
        <Text style={[styles.name, { color: colors.text }]}>{title}</Text>
        <Text style={line}>{when}</Text>
        <Text style={line}>{state}</Text>
      </View>
      {!own && canDiscard(listen) ? (
        <View style={styles.buttons}>
          {canPost(listen) ? (
            <Button ref={post} label="Post" fullLabel={`Post ${title}, ${when}`} waiting={waiting} onPress={onPost} />
          ) : null}
          <Button ref={discard} label="Discard" fullLabel={`Discard ${title}, ${when}`} waiting={waiting} onPress={onDiscard} />
        </View>
      ) : null}
    </View>
  );
}

/** The person's own Listens, posted or not, and posting or discarding one that is not. */
export function JournalScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const journal = useJournal();
  const { listens, signedOut, busy, problem, old, now, reload, asked, acting, close, signIn } = journal;
  const rows = listens ?? [];

  // `old`: the last try that ended failed, so what was read before it may no longer be so.
  const mark = old && rows.length ? ' What is shown may be old.' : '';
  const wrong = problem ? loadProblem(problem) + mark : '';
  const askSignIn = signedOut && !old;
  // Not while it is read again: a Listen just made may be missing from the last answer.
  const none = listens?.length === 0 && !busy && !old;
  let line = '';
  if (askSignIn) line = 'Sign in to see your own Listens here, posted or private.';
  else if (none) line = 'You have no Listens yet.';
  // With a good list on the screen, reading it again needs no word.
  else if (busy && !wrong && (old || !rows.length)) line = `Looking…${mark}`;
  else if (rows.length >= JOURNAL_LIMIT) line = `These are your ${JOURNAL_LIMIT} newest Listens. There may be older ones.`;
  else if (rows.length) line = `You have ${rows.length} ${rows.length === 1 ? 'Listen' : 'Listens'}.`;
  // The count stays on the screen while it is read again, but it is said only once it is sure.
  const unsure = busy && !old && rows.length > 0;
  // Nor from under the sheet, which has its own.
  useAnnounce(asked || unsure ? '' : [wrong, line].filter(Boolean).join(' '));

  // From the sheet back to the button that opened it, or, once that is gone, to its Listen.
  const [opener, setOpener] = useState<Acting | null>(null);
  const button = useRef<Target>(null);
  const words = useRef<Target>(null);
  const heading = useRef<Target>(null);
  const isOpen = asked !== null;
  const wasOpen = useRef(false);
  const inFront = useIsFocused();
  useEffect(() => {
    if (wasOpen.current && !isOpen && inFront) moveFocus(button.current ?? words.current ?? heading.current);
    wasOpen.current = isOpen;
  }, [isOpen, inFront]);

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 24, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 },
      ]}>
      <View ref={heading} accessible accessibilityRole="header" aria-level={1} tabIndex={-1} style={styles.noOutline}>
        <Text style={[styles.title, { color: colors.text }]}>Journal</Text>
      </View>
      {wrong ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.text, { color: colors.error }]}>
          {wrong}
        </Text>
      ) : null}
      <View accessibilityLiveRegion="polite">
        {line ? <Text style={[styles.text, { color: colors.text }]}>{line}</Text> : null}
      </View>
      {wrong || askSignIn || none ? (
        <View style={styles.buttons}>
          {wrong ? <Button label="Try again" onPress={reload} /> : null}
          {askSignIn ? <Button primary label="Sign in" onPress={() => requireSession('/journal')} /> : null}
          {askSignIn || none ? <Button label="Go listen" onPress={() => router.navigate('/listen')} /> : null}
        </View>
      ) : null}
      {rows.map((listen) => {
        const opened = opener?.id === listen.id ? opener.kind : null;
        return (
          <Row
            key={listen.id}
            listen={listen}
            now={now}
            acting={acting}
            onPost={() => {
              setOpener({ id: listen.id, kind: 'post' });
              journal.askToPost(listen);
            }}
            onDiscard={() => {
              setOpener({ id: listen.id, kind: 'discard' });
              journal.askToDiscard(listen);
            }}
            words={opened ? words : undefined}
            post={opened === 'post' ? button : undefined}
            discard={opened === 'discard' ? button : undefined}
          />
        );
      })}
      {asked?.kind === 'post' ? (
        <PostSheet asked={asked} posting={acting?.id === asked.listen.id} onPost={journal.post} onSignIn={signIn} onClose={close} />
      ) : null}
      {asked?.kind === 'discard' ? (
        <DiscardSheet
          asked={asked}
          discarding={acting?.id === asked.listen.id}
          onDiscard={journal.discard}
          onSignIn={signIn}
          onClose={close}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: 8, paddingBottom: 32 },
  noOutline: { outlineWidth: 0 },
  title: { fontFamily: fontFamily.display, fontSize: 32, textTransform: 'uppercase' },
  text: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  words: { gap: 4 },
  name: { fontFamily: fontFamily.body, fontSize: 16, fontWeight: '700' },
});
