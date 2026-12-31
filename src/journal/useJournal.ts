// A person's own Listens, and posting one of them. Nothing here logs: they are private.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { type MyListen, myListens } from '../data/journal';
import { fetchInsight, ListenError, publishListen } from '../data/listen';
import { problemOf, type ReadProblem } from '../data/read';
import { accountNow, requireSession, useSession } from '../lib/auth';
import { onPostNews, type PostNews, tellPostNews } from '../listen/postNews';

/** `session-unread`: who is signed in could not be told, for example offline. */
export type JournalProblem = 'session-unread' | ReadProblem;

/**
 * `tried`: the last try to post it got no answer.
 * - `no-answer`: and it has not been read since, so it may be public.
 * - `still-private`: and a read begun after that had it as not posted.
 */
export type OwnListen = MyListen & { tried?: 'no-answer' | 'still-private' };

/** Why a post did not go through, apart from `tried`. Nothing was changed. */
export type PostProblem = 'signed-out' | 'wrong-account' | 'session-unread';

/** What is asked about one Listen, and then its answer. `gone`: it is no longer in the account. */
export type Asked = { listen: OwnListen; step: 'ask' | 'posted' | 'gone'; problem: PostProblem | null };

const MINUTE_MS = 60_000;

/**
 * The Listens of whoever is signed in, read again each time the tab or the app comes to the
 * front. With a `problem`, the latest try failed, and `listens` is the last good answer for the
 * same account, if there was one.
 */
export function useJournal() {
  const viewer = useSession()?.user.id ?? null;
  const [now, setNow] = useState(Date.now);
  // Goes up when it must be read again. 0: not opened yet.
  const [turn, setTurn] = useState(0);
  /** Another screen is, or just was, in front, where a Listen can have been made or posted. */
  const [away, setAway] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const reload = useCallback(() => {
    setAway(false);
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
        setAway(true);
        // On a phone it would stay on top of the screen that opens.
        setAsked(null);
      };
    }, [reload]),
  );

  const [answer, setAnswer] = useState<{ turn: number; account: string | null; listens: OwnListen[] } | null>(null);
  const [failed, setFailed] = useState<{ turn: number; viewer: string | null; problem: JournalProblem } | null>(null);
  // Nothing of one account stays, also not for when it comes back.
  const [shownTo, setShownTo] = useState(viewer);
  if (shownTo !== viewer) {
    setShownTo(viewer);
    setAnswer(null);
    setFailed(null);
    setAsked(null);
  }
  /** The Listens whose last try to post got no answer. A read finds out what became of them. */
  const lost = useRef(new Set<string>());
  /** Those known to be posted. A lost answer cannot make that unsure again. */
  const known = useRef(new Set<string>());
  /** The one being posted. State updates too late to stop a second tap. */
  const inFlight = useRef<string | null>(null);
  const reading = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!turn) return;
    const cancel = new AbortController();
    reading.current = cancel;
    const load = async () => {
      const fail = (problem: JournalProblem) => !cancel.signal.aborted && setFailed({ turn, viewer, problem });
      let account: string | null;
      try {
        // Also with a `viewer`: if their session cannot be refreshed, the server would be asked
        // as no one, and would say that they have none.
        account = await accountNow();
      } catch {
        return fail('session-unread');
      }
      if (cancel.signal.aborted) return;
      // Nothing read for one account may stay for the next, or for no one.
      setAnswer((last) => (last?.account === account ? last : null));
      try {
        const rows = account ? await myListens(account, cancel.signal) : [];
        if (cancel.signal.aborted) return;
        const listens = rows.map((row): OwnListen => {
          const { id, published } = row;
          if (!published) {
            known.current.delete(id);
            return lost.current.has(id) ? { ...row, tried: 'still-private' } : row;
          }
          // A post from here did work, before its answer or without one, so do what follows a post.
          if ((lost.current.has(id) || inFlight.current === id) && !known.current.has(id)) void fetchInsight(id);
          lost.current.delete(id);
          known.current.add(id);
          tellPostNews('journal', id, 'posted');
          return row;
        });
        setNow(Date.now());
        setAnswer({ turn, account, listens });
        setFailed(null);
        // One that is not in it may only be older than those that are.
        setAsked((last) => {
          const listen = last && listens.find(({ id }) => id === last.listen.id);
          return listen ? { ...last, listen, step: listen.published ? 'posted' : last.step } : last;
        });
      } catch (error) {
        fail(problemOf(error));
      }
    };
    void load();
    return () => cancel.abort();
  }, [turn, viewer]);

  /** Drops a read begun before a change, whose cleanup would abort it a moment too late, and reads again. */
  const readAgain = useCallback(() => {
    reading.current?.abort();
    // Not before it was first opened.
    setTurn((last) => last && last + 1);
  }, []);
  /** Shows what came of a post, made here or in the Listen tab. */
  const learn = useCallback(
    (id: string, news: PostNews) => {
      const posted = news === 'posted' || known.current.has(id);
      if (posted) {
        lost.current.delete(id);
        known.current.add(id);
      } else lost.current.add(id);
      const update = (row: OwnListen): OwnListen =>
        row.id !== id ? row : posted ? { ...row, published: true, tried: undefined } : { ...row, tried: 'no-answer' };
      setAnswer((last) => last && { ...last, listens: last.listens.map(update) });
      setAsked((last) =>
        last?.listen.id === id ? { ...last, listen: update(last.listen), step: posted ? 'posted' : last.step } : last,
      );
      readAgain();
    },
    [readAgain],
  );
  useEffect(() => onPostNews('listen', learn), [learn]);

  /** The one being posted. It goes on when its question is closed by leaving the tab. */
  const [posting, setPosting] = useState<string | null>(null);

  const post = async () => {
    if (!viewer || asked?.step !== 'ask' || inFlight.current) return;
    const { id } = asked.listen;
    const tell = (change: Partial<Asked>) => setAsked((last) => (last?.listen.id === id ? { ...last, ...change } : last));
    inFlight.current = id;
    setPosting(id);
    tell({ problem: null });
    try {
      const account = await accountNow().catch(() => undefined);
      if (account === undefined) return tell({ problem: 'session-unread' });
      if (account !== viewer) return tell({ problem: account ? 'wrong-account' : 'signed-out' });
      try {
        // If another account signs in before this is sent, the server finds no such Listen of theirs.
        await publishListen(id);
      } catch (error) {
        const code = error instanceof ListenError ? error.code : null;
        if (code === 'signed-out') return tell({ problem: code });
        if (code === 'not-found') {
          const still = await accountNow().catch(() => undefined);
          if (still !== viewer) return tell({ problem: still === undefined ? 'session-unread' : 'wrong-account' });
          tell({ step: 'gone' });
          setAnswer((last) => last && { ...last, listens: last.listens.filter((row) => row.id !== id) });
          return readAgain();
        }
        if (!known.current.has(id)) tellPostNews('journal', id, 'maybe-posted');
        return learn(id, 'maybe-posted');
      }
      // The portal keeps an insight only for a posted Listen: this one is stored and public. It
      // never rejects. A read that found the post first has asked for it.
      if (!known.current.has(id)) void fetchInsight(id);
      tellPostNews('journal', id, 'posted');
      learn(id, 'posted');
    } finally {
      inFlight.current = null;
      setPosting(null);
    }
  };

  // At once when it changes, before `accountNow` has answered. No `viewer` alone does not mean
  // signed out: `accountNow` decides that, above.
  const own = answer?.account === viewer ? answer : null;
  const failure = failed?.viewer === viewer ? failed : null;
  const problem = !away && failure?.turn === turn ? failure.problem : null;
  return {
    /** Null while it is not known, and when signed out. */
    listens: own?.account ? own.listens : null,
    /** Asked and answered. */
    signedOut: own !== null && own.account === null,
    /** The latest try is still under way, or about to start. */
    busy: away || (!problem && own?.turn !== turn),
    problem,
    /** The last try that ended failed, also while the next is under way, so the rest may be old. */
    old: failure !== null,
    now,
    reload,
    asked,
    posting,
    /** Not while another is being posted: that one goes first. */
    ask: (listen: OwnListen) => {
      if (!inFlight.current) setAsked({ listen, step: 'ask', problem: null });
    },
    post,
    /** Not while it is being posted: its answer would be missed. */
    close: () => {
      if (asked?.step !== 'ask' || inFlight.current !== asked.listen.id) setAsked(null);
    },
    signIn: () => {
      setAsked(null);
      requireSession('/journal');
    },
  };
}
