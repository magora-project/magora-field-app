// The microphone, through expo-audio. recorderMachine.ts has the rules for a take;
// this drives the native recorder and reports to it. Nothing here logs: a file path
// is private. Behaviour noted as "iOS", "Android" or "web" was read from the source
// of expo-audio 58.0.12.
import {
  type AudioMode,
  type AudioRecorder,
  RecordingPresets,
  type RecordingStatus,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  setIsAudioActiveAsync,
  useAudioRecorder,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { type Machine, MAX_MS, type RecEvent, reduce } from './recorderMachine';

const POLL_MS = 250;
// A native limit can fire a moment before our own clock reaches it.
const LIMIT_SLACK_MS = 1_000;
const STOP_LIMIT_MS = 5_000;
const ABANDONED_LIMIT_MS = 1_000;
// The finished event comes with the stop. iOS may send none after an interruption.
const FINISHED_LIMIT_MS = 5_000;
const FINISHED_LIMIT_IOS_MS = 1_000;
/** Shown as a level of 0; 0 dBFS, the loudest, is 1. */
const QUIET_DB = -60;

// m4a (AAC) on phones and webm on web, about 5 MB for 5 minutes.
const OPTIONS = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };

const RECORDING_MODE: Partial<AudioMode> = {
  allowsRecording: true,
  allowsBackgroundRecording: true,
  // iOS refuses allowsRecording without this.
  playsInSilentMode: true,
  // iOS: pauses other apps' sound, which would otherwise be in the take.
  interruptionMode: 'doNotMix',
};
const IDLE_MODE: Partial<AudioMode> = {
  allowsRecording: false,
  allowsBackgroundRecording: false,
  playsInSilentMode: true,
  interruptionMode: 'mixWithOthers',
};

/**
 * - `permission-denied`: the microphone was refused; `start` can ask again.
 * - `permission-blocked`: refused, and only the phone's Settings can allow it.
 * - `start-failed`: nothing was recorded, for example because of a phone call, or
 *   because another screen is recording.
 * - `take-lost`: the take was long enough to keep, but its audio could not be saved.
 */
export type RecorderProblem = 'permission-denied' | 'permission-blocked' | 'start-failed' | 'take-lost';

export type Recorder = {
  machine: Machine;
  /** Loudness now, from 0 to 1. */
  level: number;
  /**
   * The audio of a finished, kept take, and otherwise null. It comes a moment after
   * `machine` says `stopped`: null with no `problem` then means it is still being saved.
   * From here the file is the caller's to delete.
   */
  uri: string | null;
  /**
   * What went wrong with the last start or take. The next `start` clears it. If the take
   * before is lost while that start waits for it, this says so and nothing is recorded.
   */
  problem: RecorderProblem | null;
  /** Resolves when recording has begun or failed. Never rejects. Ignored while a take is running. */
  start: () => Promise<void>;
  /** Resolves when the take is saved or gone. Never rejects. Cancels a start still in progress. */
  stop: () => Promise<void>;
};

type View = Pick<Recorder, 'machine' | 'uri' | 'problem'>;

type Take = {
  recorder: AudioRecorder;
  phase: 'starting' | 'recording' | 'ended';
  /** Known once prepared, but on web only when finished. */
  uri: string | null;
  startedAt: number;
  poll?: ReturnType<typeof setInterval>;
  subscription?: { remove: () => void };
  /** The first finished event. */
  status?: RecordingStatus;
  finished: Promise<RecordingStatus>;
  onFinished: (status: RecordingStatus) => void;
  /** Settles when the screen unmounts. */
  abandoned: Promise<void>;
};

/**
 * The audio mode is the whole app's, so who has the microphone is too: one screen's take
 * must not end another's.
 * - `take`: the one recording now.
 * - `started`: settles once the last `start` has begun recording or given up.
 * - `released`: settles once the last take to record has left recording mode.
 */
const microphone: { take: Take | null; started: Promise<void>; released: Promise<void> } = {
  take: null,
  started: Promise.resolve(),
  released: Promise.resolve(),
};

function newTake(recorder: AudioRecorder, abandoned: Promise<void>): Take {
  let onFinished: Take['onFinished'] = () => {};
  const finished = new Promise<RecordingStatus>((resolve) => {
    onFinished = resolve;
  });
  return { recorder, phase: 'starting', uri: null, startedAt: 0, finished, onFinished, abandoned };
}

/**
 * Prepares the recorder. Android can leave this unanswered for good if the recorder is
 * released meanwhile, so after an unmount it is given up. Web is not: only its answer
 * lets the microphone be freed.
 */
async function prepare({ recorder, abandoned }: Take): Promise<void> {
  const prepared = recorder.prepareToRecordAsync();
  if (Platform.OS === 'web') return prepared;
  const givenUp = abandoned
    .then(() => within(ABANDONED_LIMIT_MS, prepared.then(() => true)))
    .then((done) => {
      if (!done) throw new Error('The recorder was released');
    });
  await Promise.race([prepared, givenUp]);
}

/** The result, or `undefined` if it rejects or takes longer than `ms`. */
async function within<T>(ms: number, work: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([work.catch(() => undefined), expired]);
  } finally {
    clearTimeout(timer);
  }
}

function toLevel(decibels: number | undefined): number {
  return decibels === undefined ? 0 : Math.min(1, Math.max(0, 1 - decibels / QUIET_DB));
}

function hasAudio(uri: string): boolean {
  if (Platform.OS === 'web') return true;
  try {
    const file = new File(uri);
    return file.exists && file.size > 0;
  } catch {
    return false;
  }
}

function deleteAudio(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    if (Platform.OS === 'web') URL.revokeObjectURL(uri);
    else new File(uri).delete();
  } catch {
    // Already gone, or never written.
  }
}

/** The take's length. Read it before stopping the native recorder, which resets it to 0. */
function finalLength({ recorder, startedAt }: Take): number {
  // 0 if the recorder already ended by itself. Ticks may have stalled long before
  // (Android stops JavaScript timers while the screen is locked), so use the clock.
  let native = 0;
  let running = false;
  try {
    native = recorder.getStatus().durationMillis;
    running = recorder.isRecording;
  } catch {
    // In a bad state. It must still be stopped, so the clock has to do.
  }
  const ms = native || performance.now() - startedAt;
  return Math.round(!running && ms >= MAX_MS - LIMIT_SLACK_MS ? Math.max(ms, MAX_MS) : ms);
}

/**
 * Stops the native recorder and returns the finished audio, or null if it cannot be
 * trusted. Never rejects: every later take waits for it. `length` is the take's, in ms.
 * An `abandoned` one's recorder is released on unmount, and on phones its finished event
 * then never comes.
 */
async function stopNative(take: Take, length = 0, abandoned = false): Promise<string | null> {
  const ios = Platform.OS === 'ios';
  // At its limit the native recorder is stopping itself. A second stop at that moment
  // fails on Android, and reports the good take as failed.
  if (length >= MAX_MS - LIMIT_SLACK_MS) await within(2 * LIMIT_SLACK_MS, take.finished);
  let stopped: boolean | undefined;
  if (!take.status || take.status.hasError) {
    stopped = await within(
      STOP_LIMIT_MS,
      // Async, because a released recorder throws instead of rejecting.
      (async () => {
        await take.recorder.stop();
        return true;
      })(),
    );
  }
  const wait = abandoned ? 0 : ios ? FINISHED_LIMIT_IOS_MS : FINISHED_LIMIT_MS;
  const status = await within(wait, take.finished);
  try {
    take.subscription?.remove();
  } catch {
    // The take is safe all the same.
  }
  if (Platform.OS === 'web') take.uri = status?.url ?? null;
  // A failed stop on Android, an error, and an iOS media services reset name no file:
  // what they leave is not complete. iOS does not say if a normal finish went wrong.
  const good = status ? !status.hasError && !!status.url : ios && !!stopped;
  return good && take.uri && hasAudio(take.uri) ? take.uri : null;
}

/** Gives the microphone and the sound back to the phone. */
async function leaveRecordingMode(): Promise<void> {
  // iOS keeps the audio session active after a take, so other apps' sound would stay
  // paused. It also disables expo-audio's players: call setIsAudioActiveAsync(true)
  // before playing any.
  if (Platform.OS === 'ios') await setIsAudioActiveAsync(false).catch(() => {});
  await setAudioModeAsync(IDLE_MODE).catch(() => {});
}

/**
 * Records one take at a time, and keeps going with the screen locked. The phone can
 * end a take too, such as for a call on iOS: it is then judged like any other. On
 * Android expo-audio does not notice a call: the take goes on, probably silent meanwhile.
 *
 * Keep the component that calls this mounted during a take: unmounting discards it.
 */
export function useRecorder(): Recorder {
  const [view, setView] = useState<View>({
    machine: { state: 'ready', elapsedMs: 0 },
    uri: null,
    problem: null,
  });
  const [level, setLevel] = useState(0);
  // Native events arrive between renders, so the truth is here and `view` follows it.
  const latest = useRef(view);
  const current = useRef<Take | null>(null);
  const mounted = useRef(true);
  /** Settles on unmount, for every take this screen began, cancelled ones included. */
  const unmounted = useRef<Promise<void>>(Promise.resolve());

  const show = useCallback((change: Partial<View>) => {
    latest.current = { ...latest.current, ...change };
    setView(latest.current);
  }, []);

  const send = useCallback(
    (event: RecEvent) => {
      const machine = reduce(latest.current.machine, event);
      if (machine !== latest.current.machine) show({ machine });
      return machine.state;
    },
    [show],
  );

  /** Ends the take in `current`. `event` is why; without one the take is thrown away. */
  const end = useCallback(
    (take: Take, event?: 'stop' | 'interrupt') => {
      if (take.phase !== 'recording') return;
      take.phase = 'ended';
      current.current = null;
      microphone.take = null;
      clearInterval(take.poll);
      let keep = false;
      const length = finalLength(take);
      if (event) {
        send({ type: 'tick', ms: length });
        keep = send({ type: event }) === 'stopped';
        setLevel(0);
      }
      microphone.released = (async () => {
        const audio = await stopNative(take, event && length, !event);
        if (keep && audio && mounted.current) {
          show({ uri: audio });
        } else {
          deleteAudio(take.uri);
          if (keep) show({ problem: 'take-lost' });
        }
        await leaveRecordingMode();
      })();
    },
    [send, show],
  );

  // Before useAudioRecorder, so that on unmount this runs before it releases the recorder.
  useEffect(() => {
    mounted.current = true;
    let settle = () => {};
    unmounted.current = new Promise<void>((resolve) => {
      settle = resolve;
    });
    return () => {
      mounted.current = false;
      const take = current.current;
      if (take?.phase === 'recording') end(take);
      else if (take) take.phase = 'ended';
      settle();
      current.current = null;
    };
  }, [end]);

  const recorder = useAudioRecorder(OPTIONS);

  /** The native recorder has started, so the machine starts with it. */
  const run = useCallback(
    (take: Take) => {
      take.phase = 'recording';
      microphone.take = take;
      show({ uri: null });
      send({ type: 'start' });
      take.poll = setInterval(() => {
        try {
          // iOS pauses the recorder for a call, sends no event, and can resume it later.
          if (!take.recorder.isRecording) return end(take, 'interrupt');
          const { durationMillis, metering } = take.recorder.getStatus();
          setLevel(toLevel(metering));
          if (send({ type: 'tick', ms: durationMillis }) !== 'recording') end(take, 'stop');
        } catch {
          end(take, 'interrupt');
        }
      }, POLL_MS);
    },
    [end, send, show],
  );

  /** Takes a new take as far as recording. Returns the problem, if there was one. */
  const begin = useCallback(
    async (take: Take): Promise<RecorderProblem | null> => {
      const cancelled = () => take.phase === 'ended';
      let prepared = false;
      try {
        const permission = await requestRecordingPermissionsAsync();
        if (cancelled()) return null;
        if (!permission.granted) return permission.canAskAgain ? 'permission-denied' : 'permission-blocked';
      } catch {
        return 'start-failed';
      }
      try {
        // Before preparing: Android then binds the service that records in the background.
        await setAudioModeAsync(RECORDING_MODE);
        if (!cancelled()) {
          await prepare(take);
          prepared = true;
          if (Platform.OS !== 'web') take.uri = take.recorder.uri;
        }
        if (!cancelled()) {
          take.subscription = take.recorder.addListener('recordingStatusUpdate', (status) => {
            if (!status.isFinished) return;
            take.status ??= status;
            take.onFinished(status);
            // Ended without us: the limit, Android's Stop notification or an error.
            end(take, 'interrupt');
          });
          take.startedAt = performance.now();
          // The native recorder keeps the limit even when our ticks stall.
          take.recorder.record({ forDuration: MAX_MS / 1_000 });
          // iOS and Android can refuse without throwing.
          if (take.recorder.isRecording) {
            run(take);
            return null;
          }
        }
      } catch {
        // Cleaned up below.
      }
      const wasCancelled = cancelled();
      if (prepared) {
        try {
          take.subscription ??= take.recorder.addListener('recordingStatusUpdate', take.onFinished);
          // Web frees the microphone only when a started recorder stops.
          if (Platform.OS === 'web' && !take.recorder.isRecording) take.recorder.record();
        } catch {
          // Nothing more can be done.
        }
        await stopNative(take, 0, !mounted.current);
      }
      deleteAudio(take.uri);
      await leaveRecordingMode();
      return wasCancelled ? null : 'start-failed';
    },
    [end, run],
  );

  const start = useCallback(async () => {
    if (current.current || !mounted.current) return;
    const take = newTake(recorder, unmounted.current);
    current.current = take;
    show({ problem: null });
    const before = microphone.started;
    const beginning = (async () => {
      await before;
      // Another screen's take may have ended since the tap, or during this wait. Nothing
      // can come between the last check here and the ones below.
      let released;
      do {
        released = microphone.released;
        await released;
      } while (released !== microphone.released);
      if (take.phase === 'ended') return null;
      // Set since the tap, so it is the take before that was lost.
      if (latest.current.problem) return latest.current.problem;
      // Another screen's. Waiting would start this one minutes after the tap.
      return microphone.take ? 'start-failed' : begin(take);
    })();
    microphone.started = beginning.then(() => {});
    const problem = await beginning;
    if (take.phase === 'starting') {
      current.current = null;
      show({ problem });
    }
  }, [begin, recorder, show]);

  const stop = useCallback(async () => {
    const take = current.current;
    if (take?.phase === 'recording') {
      end(take, 'stop');
    } else if (take) {
      // Still starting: `begin` sees this and cleans up.
      take.phase = 'ended';
      current.current = null;
      await microphone.started;
      return;
    }
    await microphone.released;
  }, [end]);

  return { ...view, level, start, stop };
}
