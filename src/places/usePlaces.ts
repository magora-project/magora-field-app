import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import type { PlaceNode } from '../data/place';
import { followedPlaces } from '../data/places';
import { problemOf, type ReadProblem } from '../data/read';
import { accountNow, useSession } from '../lib/auth';

/** `session-unread`: who is signed in could not be told, for example offline. */
export type PlacesProblem = 'session-unread' | ReadProblem;

/** `account`: whose `places` they are, or null for no one. `viewer`: who `useSession` named when it was asked. */
type Answer = { turn: number; viewer: string | null; account: string | null; places: PlaceNode[] };

/**
 * The places that whoever is signed in follows, read again each time the tab or the app comes to
 * the front. With a `problem`, the latest try failed, and `places` is the last good answer for
 * the same account, if there was one.
 */
export function usePlaces() {
  const viewer = useSession()?.user.id ?? null;
  // Goes up when it must be read again. 0: not opened yet.
  const [turn, setTurn] = useState(0);
  /** Another screen is, or just was, in front, where a follow can have been made or stopped. */
  const [away, setAway] = useState(false);
  const reload = useCallback(() => {
    setAway(false);
    setTurn((last) => last + 1);
  }, []);
  useFocusEffect(
    useCallback(() => {
      reload();
      const front = AppState.addEventListener('change', (state) => {
        if (state === 'active') reload();
      });
      return () => {
        front.remove();
        setAway(true);
      };
    }, [reload]),
  );

  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failed, setFailed] = useState<{ turn: number; viewer: string | null; problem: PlacesProblem } | null>(null);
  useEffect(() => {
    if (!turn) return;
    const cancel = new AbortController();
    const load = async () => {
      const fail = (problem: PlacesProblem) => !cancel.signal.aborted && setFailed({ turn, viewer, problem });
      let account: string | null;
      try {
        // Also with a `viewer`: if their session cannot be refreshed, the server would be asked
        // as no one, and would say that they follow nothing.
        account = await accountNow();
      } catch {
        return fail('session-unread');
      }
      if (cancel.signal.aborted) return;
      // Nothing read for one account may stay for the next, or for no one.
      setAnswer((last) => (last?.account === account ? last : null));
      try {
        const places = account ? await followedPlaces(account, cancel.signal) : [];
        if (cancel.signal.aborted) return;
        setAnswer({ turn, viewer, account, places });
        setFailed(null);
      } catch (error) {
        fail(problemOf(error));
      }
    };
    void load();
    return () => cancel.abort();
  }, [turn, viewer]);

  // Checked at each render: when the account changes, the effect above runs a moment too late.
  const places = answer?.account && answer.account === viewer ? answer.places : null;
  const signedOut = answer !== null && answer.account === null && answer.viewer === viewer;
  const failure = failed?.viewer === viewer ? failed : null;
  const problem = !away && failure?.turn === turn ? failure.problem : null;
  return {
    /** Null while it is not known, and when signed out. */
    places,
    /** Asked and answered. That `useSession` names no one does not mean this. */
    signedOut,
    /** The latest try is still under way, or about to start. */
    busy: away || (!problem && (!(places || signedOut) || answer?.turn !== turn)),
    problem,
    /** The last try that ended failed, also while the next is under way, so the rest may be old. */
    old: failure !== null,
    reload,
  };
}
