// Following one place, as whoever is signed in. Nothing here logs: accounts, handles and what
// people follow are private.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { claimHandle, type Listener, myListener } from '../data/listener';
import { followPlace, isFollowing, unfollowPlace } from '../data/place';
import { codeOf, problemOf, type ReadProblem } from '../data/read';
import { accountNow, requireSession, useSession } from '../lib/auth';

/**
 * - `session-unread`: who is signed in could not be told, for example offline.
 * - `switched`: another account is signed in than the one this was for, or none.
 */
export type FollowProblem =
  | { what: 'session-unread' | 'switched' }
  | { what: 'not-followed' | 'not-unfollowed' | 'unknown'; why: ReadProblem };

export type ClaimProblem = 'taken' | 'not-allowed' | 'unsure' | ReadProblem;

// Postgres error codes.
const NO_SUCH_ROW = '23503';
const TAKEN = '23505';
const NOT_ALLOWED = '23514';
const NOT_YOURS = '42501';

/** `reloadPlace` is called when the place may be gone. */
export function useFollow(nodeId: string, reloadPlace: () => void) {
  const viewer = useSession()?.user.id ?? null;
  /** Null until it is known, and again when it no longer is. Only for `viewer`. */
  const [following, setFollowing] = useState<boolean | null>(null);
  /** Why the latest check of it failed. Apart from `problem`, which could hide it and with it the way to check again. */
  const [unread, setUnread] = useState<ReadProblem | null>(null);
  const [problem, setProblem] = useState<FollowProblem | null>(null);
  /** The handle claimed on this visit. */
  const [handle, setHandle] = useState<string | null>(null);
  /** The person stopped following on this visit. */
  const [stopped, setStopped] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [busy, setBusy] = useState(false);

  // Nothing said to one account may stay for the next.
  const [shownTo, setShownTo] = useState(viewer);
  if (shownTo !== viewer) {
    setShownTo(viewer);
    setFollowing(null);
    setUnread(null);
    setProblem(null);
    setHandle(null);
    setStopped(false);
    setClaiming(false);
  }

  const now = useRef({ viewer, onScreen: false });
  // Not a passive effect: a claim of the last account could end before that ran, and show its handle to this one.
  useLayoutEffect(() => {
    now.current.viewer = viewer;
  }, [viewer]);
  // State updates too late to stop a second tap.
  const inFlight = useRef(false);

  // The follow is read again each time the screen comes to the front.
  const [turn, setTurn] = useState(0);
  const checkAgain = useCallback(() => {
    setUnread(null);
    setProblem(null);
    setTurn((last) => last + 1);
  }, []);
  useFocusEffect(
    useCallback(() => {
      const { current } = now;
      current.onScreen = true;
      setTurn((last) => last + 1);
      return () => {
        current.onScreen = false;
        // On a phone it would stay on top of the screen that opens.
        setClaiming(false);
      };
    }, []),
  );
  const pending = useRef<AbortController | null>(null);
  const putOff = useRef(false);
  useEffect(() => {
    if (!viewer || !turn) return;
    // The server can answer a read begun during a write before the write. So after it.
    if (inFlight.current) {
      putOff.current = true;
      return;
    }
    const cancel = new AbortController();
    pending.current = cancel;
    // The cleanup that aborts it runs a moment after another account is on the screen.
    const stale = () => cancel.signal.aborted || now.current.viewer !== viewer;
    isFollowing(nodeId, viewer, cancel.signal).then(
      (is) => {
        if (stale()) return;
        setFollowing(is);
        // It can have been changed elsewhere, so what was said about the last tap here may no longer hold.
        if (is) setStopped(false);
        setProblem((last) => (last?.what === (is ? 'not-followed' : 'not-unfollowed') ? null : last));
      },
      // What was known before stays, if anything was.
      (error) => !stale() && setUnread(problemOf(error)),
    );
    return () => cancel.abort();
  }, [nodeId, viewer, turn]);

  const act = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await work();
    } finally {
      inFlight.current = false;
      setBusy(false);
      if (putOff.current) setTurn((last) => last + 1);
      putOff.current = false;
    }
  };

  /** Makes `account` follow the place, or not, and shows only what the server has. */
  const put = async (account: string, want: boolean): Promise<void> => {
    // The server may have answered it before this write.
    pending.current?.abort();
    const mine = () => now.current.viewer === account;
    try {
      await (want ? followPlace : unfollowPlace)(nodeId, account);
      if (!mine()) return;
      setFollowing(want);
      setStopped(!want);
    } catch (error) {
      const code = codeOf(error);
      if (code === NOT_YOURS) {
        if (mine()) setProblem({ what: 'switched' });
        return;
      }
      if (code === NO_SUCH_ROW) reloadPlace();
      // It can have worked with its answer lost, so ask.
      let is: boolean | null = null;
      try {
        is = await isFollowing(nodeId, account);
      } catch {
        // Then it is not known.
      }
      if (!mine()) return;
      setFollowing(is);
      if (is === want) return setStopped(!want);
      const why = problemOf(error);
      if (is === null) setUnread(why);
      else setProblem({ what: want ? 'not-followed' : 'not-unfollowed', why });
    }
  };

  const toggle = () => {
    // Not while it is unknown what the button would do.
    if (viewer && following === null) return;
    const want = !(viewer && following);
    void act(async () => {
      setProblem(null);
      setStopped(false);
      let account: string | null;
      try {
        // No session in `viewer` does not prove that the person is signed out.
        account = await accountNow();
      } catch {
        return setProblem({ what: 'session-unread' });
      }
      if (!now.current.onScreen) return;
      if (!account) return requireSession(`/place/${nodeId}`);
      // Without a `viewer`, the session was only read or refreshed now.
      if (viewer && account !== viewer) return setProblem({ what: 'switched' });
      if (!want) return put(account, false);
      let listener: Listener | null;
      try {
        listener = await myListener(account);
      } catch (error) {
        if (now.current.viewer === account) setProblem({ what: 'not-followed', why: problemOf(error) });
        return;
      }
      if (listener) return put(account, true);
      if (now.current.onScreen && now.current.viewer === account) setClaiming(true);
    });
  };

  /** Claims `wanted`, then follows. Resolves to what is wrong with it, or null once the sheet can close. */
  const claim = async (wanted: string): Promise<ClaimProblem | null> => {
    let wrong: ClaimProblem | null = null;
    await act(async () => {
      if (!viewer) return;
      let listener: Listener | null = null;
      try {
        listener = await claimHandle(viewer, wanted);
      } catch (error) {
        const code = codeOf(error);
        if (code === NOT_ALLOWED) {
          wrong = 'not-allowed';
          return;
        }
        if (code === NOT_YOURS) {
          setClaiming(false);
          return setProblem({ what: 'switched' });
        }
        // `TAKEN` also means that this account has a handle, and a lost answer can hide one
        // just claimed. Both are found by looking.
        try {
          listener = await myListener(viewer);
        } catch {
          wrong = 'unsure';
          return;
        }
        if (!listener) {
          wrong = code === TAKEN ? 'taken' : problemOf(error);
          return;
        }
      }
      if (now.current.viewer !== viewer) return;
      setHandle(listener.handle);
      await put(viewer, true);
      setClaiming(false);
    });
    return wrong;
  };

  return {
    /** Null while it is not known. Signed out, a person follows nothing. */
    following: viewer ? following : false,
    // Not knowing comes first, as nothing else can be done, and no longer matters once it is known.
    problem: viewer && following === null && unread ? { what: 'unknown' as const, why: unread } : problem,
    handle,
    stopped,
    busy,
    claiming,
    toggle,
    checkAgain,
    claim,
    closeClaim: () => {
      if (!inFlight.current) setClaiming(false);
    },
  };
}
