import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { problemOf, type ReadProblem } from '../data/read';
import { type Feed, todayFeed } from '../data/today';
import { accountNow, useSession } from '../lib/auth';

/** `session-unread`: who is signed in could not be told, for example offline. */
export type TodayProblem = 'session-unread' | ReadProblem;

const MINUTE_MS = 60_000;

/**
 * The feed of whoever is signed in, or of no one, read again each time the tab or the app comes
 * to the front. `now` moves on while it is open. With a `problem`, the latest try failed, and
 * `feed` is the last good answer for the same account, if there was one.
 */
export function useToday() {
  const viewer = useSession()?.user.id ?? null;
  const [now, setNow] = useState(Date.now);
  // Goes up when it must be read again. 0: not opened yet.
  const [turn, setTurn] = useState(0);
  const reload = useCallback(() => {
    setNow(Date.now());
    setTurn((last) => last + 1);
  }, []);
  useFocusEffect(
    useCallback(() => {
      reload();
      const front = AppState.addEventListener('change', (state) => {
        if (state === 'active') reload();
      });
      const clock = setInterval(() => setNow(Date.now()), MINUTE_MS);
      return () => {
        front.remove();
        clearInterval(clock);
      };
    }, [reload]),
  );

  const [answer, setAnswer] = useState<{ turn: number; account: string | null; feed: Feed } | null>(null);
  const [failed, setFailed] = useState<{ turn: number; viewer: string | null; problem: TodayProblem } | null>(null);
  // Nothing of one account stays, also not for when it comes back.
  const [shownTo, setShownTo] = useState(viewer);
  if (shownTo !== viewer) {
    setShownTo(viewer);
    setAnswer(null);
    setFailed(null);
  }
  useEffect(() => {
    if (!turn) return;
    const cancel = new AbortController();
    const load = async () => {
      const fail = (problem: TodayProblem) => !cancel.signal.aborted && setFailed({ turn, viewer, problem });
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
        const feed = await todayFeed(account, cancel.signal);
        if (cancel.signal.aborted) return;
        setNow(Date.now());
        setAnswer({ turn, account, feed });
        setFailed(null);
      } catch (error) {
        fail(problemOf(error));
      }
    };
    void load();
    return () => cancel.abort();
  }, [turn, viewer]);

  // At once when it changes, before `accountNow` has answered. No `viewer` alone does not make
  // the feed the public one: `accountNow` decides that, above.
  const own = answer?.account === viewer ? answer : null;
  const failure = failed?.viewer === viewer ? failed : null;
  return {
    feed: own?.feed ?? null,
    signedIn: own !== null && own.account !== null,
    /** The latest try is still under way. */
    busy: own?.turn !== turn,
    problem: failure?.turn === turn ? failure.problem : null,
    /** The last try that ended failed, also while the next is under way, so `feed` may be old. */
    old: failure !== null,
    now,
    reload,
  };
}
