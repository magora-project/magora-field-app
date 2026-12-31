// A person's own Listens, and posting or discarding one of them. Nothing here logs: they are private.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { discardPrivate, type MyListen, myListen, myListens } from '../data/journal';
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

/** Why nothing was sent, so nothing was changed. */
export type AccountProblem = 'signed-out' | 'wrong-account' | 'session-unread';

/**
 * What is known after a discard that failed.
 * - `not-discarded`: it is still there.
 * - `still-there`: it was when Magora looked, but the delete got no answer, so it can still work.
 * - `unknown`: nothing.
 */
export type DiscardProblem = 'not-discarded' | 'still-there' | 'unknown';

/** Whether to post one Listen, and then what came of it. `gone`: it is no longer in the account. */
export type AskedPost = { kind: 'post'; listen: OwnListen; step: 'ask' | 'posted' | 'gone'; problem: AccountProblem | null };
/** Whether to discard one, and then what came of it. After `failed` it can be tried again. */
export type AskedDiscard = {
  kind: 'discard';
  listen: OwnListen;
  step: 'ask' | 'discarded' | 'posted' | 'failed';
  problem: AccountProblem | DiscardProblem | null;
};
export type Asked = AskedPost | AskedDiscard;

/** The one being posted or discarded. */
export type Acting = { id: string; kind: Asked['kind'] };

/** Not answered yet, so the person can still tap, or is waiting. */
const isOpen = ({ step }: Asked) => step === 'ask' || step === 'failed';
/** Known to be deleted. Only a read made after that can show otherwise. */
const isGone = ({ step }: Asked) => step === 'gone' || step === 'discarded';

/** Why nothing may be sent for `viewer`, or null if they are still signed in. */
async function accountProblem(viewer: string): Promise<AccountProblem | null> {
  const account = await accountNow().catch(() => undefined);
  if (account === undefined) return 'session-unread';
  if (account === viewer) return null;
  return account ? 'wrong-account' : 'signed-out';
}

/** What the server has of a Listen of `viewer`: null if it is gone, undefined if that cannot be told. */
async function lookUp(viewer: string, id: string): Promise<MyListen | null | undefined> {
  // Before too: another account can have been there for the delete, and gone again after this.
  if (await accountProblem(viewer)) return undefined;
  const row = await myListen(viewer, id).catch(() => undefined);
  // To anyone else the server also answers with no row.
  return row === null && (await accountProblem(viewer)) ? undefined : row;
}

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
  /** The one being posted or discarded. State updates too late to stop a second tap. */
  const inFlight = useRef<Acting | null>(null);
  /** Remembers one that the server has as posted, and tells the Listen tab. */
  const foundPosted = useCallback((id: string) => {
    const posting = inFlight.current?.kind === 'post' && inFlight.current.id === id;
    // A post from here did work, before its answer or without one, so do what follows a post.
    if ((lost.current.has(id) || posting) && !known.current.has(id)) void fetchInsight(id);
    lost.current.delete(id);
    known.current.add(id);
    tellPostNews('journal', id, 'posted');
  }, []);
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
          foundPosted(id);
          return row;
        });
        setNow(Date.now());
        setAnswer({ turn, account, listens });
        setFailed(null);
        // One that is not in it may only be older than those that are.
        setAsked((last) => {
          const listen = last && listens.find(({ id }) => id === last.listen.id);
          if (!listen) return last;
          if (listen.published) return { ...last, listen, step: 'posted' };
          // Made again by a send from the Listen tab, which then deletes it, if it can.
          if (last.step === 'discarded') return { ...last, listen, step: 'failed', problem: 'still-there' };
          return { ...last, listen };
        });
      } catch (error) {
        fail(problemOf(error));
      }
    };
    void load();
    return () => cancel.abort();
  }, [turn, viewer, foundPosted]);

  /** Drops a read begun before a change, whose cleanup would abort it a moment too late, and reads again. */
  const readAgain = useCallback(() => {
    reading.current?.abort();
    // Not before it was first opened.
    setTurn((last) => last && last + 1);
  }, []);
  /** Shows what came of a post or a discard, made here or in the Listen tab. */
  const learn = useCallback(
    (id: string, news: PostNews) => {
      if (news === 'deleted') {
        lost.current.delete(id);
        known.current.delete(id);
        setAnswer((last) => last && { ...last, listens: last.listens.filter((row) => row.id !== id) });
        setAsked((last) => {
          if (last?.listen.id !== id) return last;
          return last.kind === 'post' ? { ...last, step: 'gone' } : { ...last, step: 'discarded' };
        });
        return readAgain();
      }
      const posted = news === 'posted' || known.current.has(id);
      if (posted) {
        lost.current.delete(id);
        known.current.add(id);
      } else lost.current.add(id);
      const update = (row: OwnListen): OwnListen =>
        row.id !== id ? row : posted ? { ...row, published: true, tried: undefined } : { ...row, tried: 'no-answer' };
      setAnswer((last) => last && { ...last, listens: last.listens.map(update) });
      setAsked((last) => {
        if (last?.listen.id !== id || isGone(last)) return last;
        const listen = update(last.listen);
        return posted ? { ...last, listen, step: 'posted' } : { ...last, listen };
      });
      readAgain();
    },
    [readAgain],
  );
  useEffect(() => onPostNews('listen', learn), [learn]);

  /** Goes on when its question is closed by leaving the tab. */
  const [acting, setActing] = useState<Acting | null>(null);
  const begin = (next: Acting | null) => {
    inFlight.current = next;
    setActing(next);
  };

  const post = async () => {
    if (!viewer || asked?.kind !== 'post' || !isOpen(asked) || inFlight.current) return;
    const { id } = asked.listen;
    const tell = (problem: AccountProblem | null) =>
      setAsked((last) => (last?.kind === 'post' && last.listen.id === id ? { ...last, problem } : last));
    begin({ id, kind: 'post' });
    tell(null);
    try {
      const problem = await accountProblem(viewer);
      if (problem) return tell(problem);
      try {
        // If another account signs in before this is sent, the server finds no such Listen of theirs.
        await publishListen(id);
      } catch (error) {
        const code = error instanceof ListenError ? error.code : null;
        if (code === 'signed-out') return tell(code);
        if (code === 'not-found') {
          const still = await accountNow().catch(() => undefined);
          if (still !== viewer) return tell(still === undefined ? 'session-unread' : 'wrong-account');
          return learn(id, 'deleted');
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
      begin(null);
    }
  };

  const discard = async () => {
    if (!viewer || asked?.kind !== 'discard' || !isOpen(asked) || inFlight.current) return;
    const { id } = asked.listen;
    // Not over an answer that came another way meanwhile.
    const tell = (change: Partial<Pick<AskedDiscard, 'step' | 'problem'>>) =>
      setAsked((last) => (last?.kind === 'discard' && last.listen.id === id && isOpen(last) ? { ...last, ...change } : last));
    begin({ id, kind: 'discard' });
    tell({ problem: null });
    try {
      const problem = await accountProblem(viewer);
      if (problem) return tell({ problem });
      try {
        await discardPrivate(viewer, id);
      } catch (error) {
        const code = error instanceof ListenError ? error.code : null;
        // Before it was sent.
        if (code === 'signed-out') return tell({ problem: code });
        const row = await lookUp(viewer, id);
        if (row === undefined) return tell({ step: 'failed', problem: 'unknown' });
        if (row?.published) {
          foundPosted(id);
          return learn(id, 'posted');
        }
        if (row) return tell({ step: 'failed', problem: code === 'not-found' ? 'not-discarded' : 'still-there' });
      }
      // Also when another account is there by now: the row is gone, and they are told nothing.
      tellPostNews('journal', id, 'deleted');
      learn(id, 'deleted');
    } finally {
      begin(null);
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
    acting,
    /** Not while another is being posted or discarded: that one goes first. */
    askToPost: (listen: OwnListen) => {
      if (!inFlight.current) setAsked({ kind: 'post', listen, step: 'ask', problem: null });
    },
    askToDiscard: (listen: OwnListen) => {
      if (!inFlight.current) setAsked({ kind: 'discard', listen, step: 'ask', problem: null });
    },
    post,
    discard,
    /** Not while it is under way: its answer would be missed. */
    close: () => {
      if (!asked || !isOpen(asked) || inFlight.current?.id !== asked.listen.id) setAsked(null);
    },
    signIn: () => {
      setAsked(null);
      requireSession('/journal');
    },
  };
}
