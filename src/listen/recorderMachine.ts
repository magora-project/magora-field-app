export const MIN_MS = 15_000;
export const MAX_MS = 300_000;

export type RecState = 'ready' | 'recording' | 'stopped' | 'discarded';

export type Machine = {
  state: RecState;
  /** Length of the take. It can pass MAX_MS if the tick that stopped it came late. */
  elapsedMs: number;
  /** Why the take ended, when it was not simply stopped or interrupted with enough audio. */
  reason?: 'too-short' | 'max-length';
};

/**
 * Events carry no take identity, so `reduce` cannot tell one take's from the
 * next's. After `start`, never send an event that belongs to an earlier take.
 */
export type RecEvent =
  | { type: 'start' }
  /**
   * `ms` is the total time recorded in this take, not the time since the last
   * tick. It is what expo-audio reports as `durationMillis`.
   */
  | { type: 'tick'; ms: number }
  /**
   * `stop` and `interrupt` judge the take by its last tick, so send a tick with
   * the final length first. Otherwise a take just over MIN_MS can be discarded.
   * Read that length before stopping the native recorder, which resets it to 0.
   */
  | { type: 'stop' }
  | { type: 'interrupt' };

/** The recorder's rules, with no I/O. An event that means nothing in the current state is ignored. */
export function reduce(state: Machine, event: RecEvent): Machine {
  if (event.type === 'start') {
    // A second start must not throw away the take in progress.
    return state.state === 'recording' ? state : { state: 'recording', elapsedMs: 0 };
  }
  // Late events after the end must not change a finished take.
  if (state.state !== 'recording') return state;

  if (event.type === 'tick') {
    // expo-audio's duration can drop to 0 once the native recorder has stopped. A
    // lower value (or NaN) must not turn a good take into a too-short one.
    if (!(event.ms > state.elapsedMs)) return state;
    return event.ms >= MAX_MS
      ? { state: 'stopped', elapsedMs: event.ms, reason: 'max-length' }
      : { state: 'recording', elapsedMs: event.ms };
  }

  return state.elapsedMs >= MIN_MS
    ? { state: 'stopped', elapsedMs: state.elapsedMs }
    : { state: 'discarded', elapsedMs: state.elapsedMs, reason: 'too-short' };
}
