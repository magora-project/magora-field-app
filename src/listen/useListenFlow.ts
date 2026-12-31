// One Listen from the microphone to the map. Nothing here logs: a take's location, file
// and account are private.
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { discardPrivate } from '../data/journal';
import {
  createListen,
  fetchInsight,
  ListenError,
  newListenId,
  pollListen,
  publishListen,
  sendListen,
  type Take as SentTake,
  uploadAudio,
} from '../data/listen';
import { accountNow, requireSession, useSession } from '../lib/auth';
import { type HeardSpecies, isHiddenSpecies, MIN_CONFIDENCE } from '../lib/species';
import { discardOwn } from './discardOwn';
import { findSpot, isInFront, type NoSpot, type Spot } from './findSpot';
import { onPostNews, type PostNews, tellPostNews } from './postNews';
import type { Machine } from './recorderMachine';
import { type RecorderProblem, useRecorder } from './useRecorder';

const CHECK_AGAIN_MS = 30_000;
const CHECK_LIMIT_MS = 10_000;

export type Step =
  | { at: 'ready'; problem: RecorderProblem | 'too-short' | null }
  | { at: 'starting' }
  | { at: 'recording'; elapsedMs: number; level: number }
  | { at: 'saving' }
  | { at: 'locating' }
  | { at: 'needs-location'; why: NoSpot }
  /** `wrongAccount`: signed in, but not with the account that recorded the take. */
  | { at: 'needs-sign-in'; wrongAccount: boolean }
  | { at: 'sending' }
  | { at: 'send-failed'; why: 'no-audio' | 'connection' }
  | { at: 'hearing' }
  | { at: 'still-hearing' }
  | { at: 'not-heard' }
  /**
   * `insight` is null until it comes, and stays null if there is none. `accuracyM` is how
   * far off the pin can be.
   */
  | { at: 'result'; voices: HeardSpecies[]; insight: string | null; accuracyM: number | null }
  | { at: 'posted' }
  /**
   * - `never-sent`: it was only here.
   * - `deleted`: the Listen was deleted from the account.
   * - `maybe-sent`: a send failed, so its audio may have arrived, and the app cannot delete that.
   */
  | { at: 'discarded'; left: 'never-sent' | 'deleted' | 'maybe-sent' };

/**
 * Why a post or a discard did not go through.
 * - `maybe-posted`: no answer to the post, so it may be public.
 * - `session-unread`: whose Listen it is could not be checked, for example offline.
 */
export type ActionProblem = 'signed-out' | 'wrong-account' | 'session-unread' | 'maybe-posted' | 'not-discarded';

/** The steps after the recorder's. */
type Later = Exclude<Step, { at: 'ready' | 'starting' | 'recording' | 'saving' }>;

type Take = Pick<SentTake, 'id' | 'uri' | 'ext' | 'detectedAt' | 'deviceInfo'> & {
  /** When it ended, or when the person last said they were still there, in ms. 0 if they may not have been. */
  endedAt: number;
  /** The account signed in when the take started, or else the first one after. Set once: a take never changes account. */
  userId?: string;
  spot?: Spot;
  /** A send has begun, so there may be a row on the server. */
  tried?: boolean;
  /** The row is on the server, and the file is gone. */
  sent?: boolean;
  /** What the Journal, which can post it too, said of it. After `posted`, only a discard changes what is shown. */
  news?: Exclude<PostNews, 'deleted'>;
  /** The person tapped a button on a screen that said that it may be on the map. A discard from then on deletes it even if it is posted. */
  warned?: boolean;
  /** It was discarded in the Journal, and is no longer the current one. */
  deleted?: boolean;
  /** How many sends got as far as making its row. */
  inserts?: number;
  /** `advance` is at work on it. */
  busy?: boolean;
};

function deleteAudio(uri: string): void {
  try {
    if (Platform.OS === 'web') URL.revokeObjectURL(uri);
    else new File(uri).delete();
  } catch {
    // Already gone.
  }
}

/**
 * Whether its row can be there although it was discarded. The first insert made the row that was
 * discarded, so only a later one can make it again.
 */
const canBeBack = ({ inserts = 0 }: Take) => inserts > 1;

/**
 * Deletes a row that a send can have made again after it was discarded. Not `discardListen`: one
 * that was posted meanwhile stays.
 */
function deleteAgain({ userId, id }: Take): void {
  discardPrivate(userId!, id).then(
    // The Journal can have read it in between.
    () => tellPostNews('listen', id, 'deleted'),
    () => {},
  );
}

const codeOf = (error: unknown) => (error instanceof ListenError ? error.code : null);

/** What to show of everything the worker heard: each species once, surest first. */
function voicesIn(species: HeardSpecies[] = []): HeardSpecies[] {
  const shown = species
    .filter((heard) => heard.confidence >= MIN_CONFIDENCE && !isHiddenSpecies(heard.common_name))
    .sort((a, b) => b.confidence - a.confidence);
  return shown.filter((heard, i) => shown.findIndex((other) => other.common_name === heard.common_name) === i);
}

/**
 * Keep the component that calls this mounted from the start of a take until it is sent:
 * the take lives only here, and unmounting discards it.
 */
export function useListenFlow() {
  const recorder = useRecorder();
  const { machine, uri, problem } = recorder;
  const session = useSession();

  const [starting, setStarting] = useState(false);
  const [later, setLater] = useState<Later | null>(null);
  const [acting, setActing] = useState<'posting' | 'discarding' | 'signing-in' | null>(null);
  const [actionProblem, setActionProblem] = useState<ActionProblem | null>(null);
  /** A post got no clear answer, so this Listen must not be called private any more. */
  const [maybePublic, setMaybePublic] = useState(false);
  /**
   * Why the last try to discard failed. Apart from `actionProblem`, which news of a post replaces.
   * `posted`: it was found to be, so it stays.
   */
  const [discardProblem, setDiscardProblem] = useState<ActionProblem | 'posted' | null>(null);
  /** The ended take, as the recorder describes it, that has been dealt with. */
  const [settled, setSettled] = useState<Machine | null>(null);

  const current = useRef<Take | null>(null);
  const began = useRef<Pick<Take, 'detectedAt' | 'deviceInfo' | 'userId'> | null>(null);
  /** The length at the last moment the take was seen recording, in ms. */
  const lastSeen = useRef(0);
  const signedInAs = useRef<string | undefined>(undefined);
  const attempt = useRef(0);
  // State updates too late to stop a second tap.
  const inFlight = useRef(false);

  /** Shows `next`, unless the person has moved on from this take, or it is posted and `next` does not know. */
  const show = useCallback((take: Take, next: Later) => {
    if (current.current === take && (take.news !== 'posted' || next.at === 'posted' || next.at === 'discarded')) setLater(next);
  }, []);

  /** Waits for the result of a sent take, for as long as its screen is open. */
  const hear = useCallback(
    async (take: Take) => {
      show(take, { at: 'hearing' });
      let heard = await pollListen(take.id);
      while (heard.status === 'timeout' && current.current === take && take.news !== 'posted') {
        show(take, { at: 'still-hearing' });
        await new Promise((resolve) => setTimeout(resolve, CHECK_AGAIN_MS));
        if (current.current !== take) return;
        heard = await pollListen(take.id, { timeoutMs: CHECK_LIMIT_MS, everyMs: CHECK_LIMIT_MS });
      }
      if (heard.status !== 'complete') return show(take, { at: 'not-heard' });
      const voices = voicesIn(heard.species);
      show(take, { at: 'result', voices, insight: null, accuracyM: take.spot?.accuracyM ?? null });
      if (!voices.length || current.current !== take) return;
      const insight = await fetchInsight(take.id);
      if (current.current === take) setLater((step) => (step?.at === 'result' ? { ...step, insight } : step));
    },
    [show],
  );

  /** Takes the take as far as it can go: its location, its account, the send, the result. */
  const advance = useCallback(async () => {
    const take = current.current;
    if (!take || take.busy) return;
    take.busy = true;
    try {
      if (!take.spot) {
        show(take, { at: 'locating' });
        const spot = await findSpot(take.endedAt);
        if (typeof spot === 'string') return show(take, { at: 'needs-location', why: spot });
        take.spot = spot;
      }
      if (current.current !== take) return;
      show(take, { at: 'sending' });
      try {
        const account = await accountNow();
        if (current.current !== take) return;
        if (!account) throw new ListenError('signed-out', 'Sign in to continue');
        take.userId ??= account;
        if (take.userId !== account) throw new ListenError('wrong-account', 'This take was recorded with another account');
        const { id, uri: file, ext, detectedAt, deviceInfo, userId, spot } = { ...take, userId: account, spot: take.spot };
        take.tried = true;
        await sendListen(
          { id, userId, uri: file, ext, lat: spot.lat, lon: spot.lon, detectedAt, deviceInfo },
          {
            uploadAudio,
            createListen: async (row) => {
              // It would make the row again.
              if (take.deleted) throw new Error('Discarded meanwhile');
              take.inserts = (take.inserts ?? 0) + 1;
              await createListen(row);
            },
          },
        );
      } catch (error) {
        if (take.deleted) return;
        // In the Journal, so an earlier send did arrive, though its answer was lost.
        if (!take.news) {
          const code = codeOf(error);
          if (code === 'signed-out' || code === 'wrong-account') {
            return show(take, { at: 'needs-sign-in', wrongAccount: code === 'wrong-account' });
          }
          return show(take, { at: 'send-failed', why: code === 'no-audio' ? code : 'connection' });
        }
      }
      if (take.deleted) return;
      take.sent = true;
      deleteAudio(take.uri);
    } finally {
      take.busy = false;
      // Unmounted meanwhile, so nothing can send it any more.
      if (current.current !== take && !take.sent) deleteAudio(take.uri);
      // Discarded meanwhile, and now nothing more can make the row.
      if (take.deleted && canBeBack(take)) deleteAgain(take);
    }
    if (current.current === take && take.news !== 'posted') await hear(take);
  }, [hear, show]);

  // Before the effects that read it.
  useEffect(() => {
    signedInAs.current = session?.user.id;
  }, [session]);

  // The take's time, time zone and account are those of its start.
  useEffect(() => {
    if (machine.state !== 'recording') return;
    const now = new Date();
    began.current = { detectedAt: now.toISOString(), deviceInfo: { tz_offset: now.getTimezoneOffset() }, userId: signedInAs.current };
  }, [machine.state]);
  useEffect(() => {
    if (machine.state === 'recording') lastSeen.current = machine.elapsedMs;
  }, [machine]);

  // The recorder says `stopped` a moment before the audio, or its loss, is known.
  const ended = machine.state === 'stopped' && machine !== settled;
  useEffect(() => {
    if (!ended || !(uri || problem)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the recorder's news, once per take
    setSettled(machine);
    if (!uri || !began.current) return;
    current.current = {
      id: newListenId(),
      uri,
      ext: Platform.OS === 'web' ? 'webm' : 'm4a',
      ...began.current,
      // A take can end by itself with the phone locked, and the app be opened, or even
      // notice, much later. So not now, nor by the final length, which can come from the
      // clock: only when it was last seen recording.
      endedAt: isInFront() ? Date.parse(began.current.detectedAt) + lastSeen.current : 0,
      userId: began.current.userId ?? signedInAs.current,
    };
    advance();
  }, [ended, uri, problem, machine, advance]);

  // Goes on after sign-in. Only news of a session counts, so a refused one cannot loop.
  const waitingFor = useRef<Later | null>(null);
  useEffect(() => {
    waitingFor.current = later;
  }, [later]);
  useEffect(() => {
    const take = current.current;
    if (!session || !take || waitingFor.current?.at !== 'needs-sign-in') return;
    advance();
  }, [session, advance]);

  useEffect(
    () => () => {
      const take = current.current;
      current.current = null;
      // At work, `advance` may still be reading the file, and deletes it after.
      if (take && !take.sent && !take.busy) deleteAudio(take.uri);
    },
    [],
  );

  /** Discarded in the Journal: nothing more is shown or heard of it here. */
  const dropDeleted = useCallback(
    (take: Take) => {
      take.deleted = true;
      // A retry, under way or ended, can have made the row again before this was known here. It is
      // deleted once no send is under way, but that can fail.
      show(take, { at: 'discarded', left: take.busy || canBeBack(take) ? 'maybe-sent' : 'deleted' });
      current.current = null;
      if (!take.busy && canBeBack(take)) deleteAgain(take);
      // At work, `advance` may still be reading the file, and deletes it after.
      if (!take.sent && !take.busy) deleteAudio(take.uri);
    },
    [show],
  );

  /** It is, or may be, posted, and not by an answer to a post from here. */
  const learn = useCallback(
    (take: Take, news: Exclude<PostNews, 'deleted'>) => {
      // Once known to be posted, a later doubt changes nothing.
      if (take.news === 'posted' && news !== 'posted') return;
      take.news = news;
      setMaybePublic(true);
      setActionProblem(news === 'posted' ? null : news);
      if (news === 'posted') {
        show(take, { at: 'posted' });
        // They tried to discard a private one, and that cannot have deleted a posted one.
        if (!take.warned) setDiscardProblem((last) => last && 'posted');
      }
      // It is in the account, so it did arrive, though the answer to the send was lost. A send
      // still under way needs the file, and `advance` sees the news when it ends.
      if (take.sent || take.busy) return;
      take.sent = true;
      deleteAudio(take.uri);
      if (news !== 'posted') void hear(take);
    },
    [hear, show],
  );

  // Posted or discarded from the Journal, where this same Listen is, or found there to be posted.
  useEffect(
    () =>
      onPostNews('journal', (id, news) => {
        const take = current.current;
        if (take?.id !== id) return;
        if (news === 'deleted') dropDeleted(take);
        else learn(take, news);
      }),
    [dropDeleted, learn],
  );

  const start = async () => {
    if (starting) return;
    const mine = ++attempt.current;
    setStarting(true);
    await recorder.start();
    if (attempt.current === mine) setStarting(false);
  };

  const cancelStart = () => {
    attempt.current++;
    setStarting(false);
    recorder.stop();
  };

  /** The person says they are where they recorded, so the position now is the take's. */
  const stillHere = () => {
    if (current.current) current.current.endedAt = Date.now();
    advance();
  };

  /** Back to Ready. The finished take, if it was sent, stays in the account as it is. */
  const leave = () => {
    current.current = null;
    setLater(null);
    setActionProblem(null);
    setMaybePublic(false);
    setDiscardProblem(null);
  };

  /** Runs one thing at a time. */
  const act = async (name: NonNullable<typeof acting>, work: (take: Take) => Promise<void>) => {
    const take = current.current;
    if (!take || inFlight.current) return;
    inFlight.current = true;
    // What they had read when they tapped. News can come, and be replaced, without them seeing it.
    if (actionProblem === 'maybe-posted' || (maybePublic && later?.at === 'still-hearing')) take.warned = true;
    setActing(name);
    setActionProblem(null);
    // Signing in is on the way to trying again, and settles only the reason.
    setDiscardProblem((last) => (last && name === 'signing-in' ? 'not-discarded' : null));
    try {
      await work(take);
    } finally {
      inFlight.current = false;
      setActing(null);
    }
  };

  const post = () =>
    act('posting', async (take) => {
      try {
        await publishListen(take.id);
        tellPostNews('listen', take.id, 'posted');
        show(take, { at: 'posted' });
        // The portal keeps an insight only for a posted Listen, so the one shown before was
        // a preview. This one is stored and public. It never rejects.
        void fetchInsight(take.id);
      } catch (error) {
        const code = codeOf(error);
        if (code === 'signed-out') return setActionProblem(code);
        if (code === 'not-found') {
          // Its own account cannot see it either: an earlier discard did work.
          const account = await accountNow().catch(() => undefined);
          if (account === take.userId) {
            show(take, { at: 'discarded', left: 'deleted' });
            tellPostNews('listen', take.id, 'deleted');
            // As after a discard: late news of a post must not replace this.
            current.current = null;
            return;
          }
          return setActionProblem(account === undefined ? 'session-unread' : 'wrong-account');
        }
        if (take.news === 'posted') {
          // The Journal has found meanwhile that it did work, but not whose post it was.
          void fetchInsight(take.id);
          return;
        }
        tellPostNews('listen', take.id, 'maybe-posted');
        setMaybePublic(true);
        setActionProblem('maybe-posted');
      }
    });

  const discard = () =>
    act('discarding', async (take) => {
      const done = (left: Extract<Step, { at: 'discarded' }>['left']) => {
        show(take, { at: 'discarded', left });
        if (left === 'deleted') tellPostNews('listen', take.id, 'deleted');
        current.current = null;
        if (!take.sent) deleteAudio(take.uri);
      };
      if (!take.tried) return done('never-sent');
      const evenPosted = !!take.warned;
      const came = await discardOwn(take.userId!, take.id, { evenPosted });
      if (came === 'deleted') return done(came);
      // The Journal can have found meanwhile that it is posted, also when nothing could be learnt here.
      const what = came !== 'gone' && take.news === 'posted' && !evenPosted ? 'posted' : came;
      if (what === 'posted') {
        // Discarded in the Journal meanwhile: that is what is shown.
        if (current.current !== take) return;
        setDiscardProblem(what);
        learn(take, what);
        tellPostNews('listen', take.id, what);
        // It can be a post from the Journal that still waits for its answer, and that then leaves
        // this to whoever found it.
        void fetchInsight(take.id);
        return;
      }
      // An unsent take must not be stuck here because the server cannot be asked. Nor is it all
      // gone if there is no row: its audio may have arrived.
      if (!take.sent) return done('maybe-sent');
      if (what === 'gone') return done('deleted');
      const why = what === 'still-there' || what === 'unknown' ? 'not-discarded' : what;
      setActionProblem(why);
      setDiscardProblem(why);
    });

  const signIn = () =>
    act('signing-in', async (take) => {
      const waiting = later?.at === 'needs-sign-in';
      // Null from useSession does not prove the person is signed out, so ask first.
      const account = await accountNow().catch(() => undefined);
      if (current.current !== take) return;
      if (account === undefined) {
        if (waiting) return show(take, { at: 'send-failed', why: 'connection' });
        return setActionProblem('session-unread');
      }
      if (!account || (take.userId && account !== take.userId)) return requireSession('/listen');
      // Signed in after all. Not awaited: it goes on until the result.
      if (waiting) advance();
    });

  let step: Step;
  if (later) step = later;
  else if (machine.state === 'recording') step = { at: 'recording', elapsedMs: machine.elapsedMs, level: recorder.level };
  else if (starting) step = { at: 'starting' };
  else if (ended && !problem) step = { at: 'saving' };
  else step = { at: 'ready', problem: problem ?? (machine.state === 'discarded' ? 'too-short' : null) };

  return { step, acting, actionProblem, maybePublic, discardProblem, start, cancelStart, stop: recorder.stop, retry: advance, stillHere, signIn, post, discard, leave };
}
