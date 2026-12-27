import { MAX_MS, MIN_MS, reduce, type Machine, type RecEvent } from '../../src/listen/recorderMachine';

const READY: Machine = { state: 'ready', elapsedMs: 0 };
const start: RecEvent = { type: 'start' };
const stop: RecEvent = { type: 'stop' };
const interrupt: RecEvent = { type: 'interrupt' };
const tick = (ms: number): RecEvent => ({ type: 'tick', ms });
const run = (...events: RecEvent[]) => events.reduce(reduce, READY);

// toStrictEqual, not toEqual: a leftover `reason: undefined` must fail too.

test('the limits are 15 s and 5 min', () => {
  expect([MIN_MS, MAX_MS]).toEqual([15_000, 300_000]);
});

test('start begins a take at zero', () => {
  expect(run(start)).toStrictEqual({ state: 'recording', elapsedMs: 0 });
});

test('a tick is the time since the start, not since the last tick', () => {
  expect(run(start, tick(200_000), tick(200_500))).toStrictEqual({ state: 'recording', elapsedMs: 200_500 });
});

test('auto-stops at 5 min', () => {
  expect(run(start, tick(299_999))).toStrictEqual({ state: 'recording', elapsedMs: 299_999 });
  expect(run(start, tick(299_999), tick(300_000))).toStrictEqual({ state: 'stopped', elapsedMs: 300_000, reason: 'max-length' });
});

test.each([300_001, 412_000])('a tick that jumps to %i ms stops, and keeps the real length', (ms) => {
  expect(run(start, tick(10_000), tick(ms))).toStrictEqual({ state: 'stopped', elapsedMs: ms, reason: 'max-length' });
});

test('stop before 15 s discards', () => {
  expect(run(start, tick(14_999), stop)).toStrictEqual({ state: 'discarded', elapsedMs: 14_999, reason: 'too-short' });
  expect(run(start, stop)).toStrictEqual({ state: 'discarded', elapsedMs: 0, reason: 'too-short' });
});

test('interrupt before 15 s discards', () => {
  expect(run(start, tick(14_999), interrupt)).toStrictEqual({ state: 'discarded', elapsedMs: 14_999, reason: 'too-short' });
  expect(run(start, interrupt)).toStrictEqual({ state: 'discarded', elapsedMs: 0, reason: 'too-short' });
});

test.each([15_000, 15_001, 299_999])('stop at %i ms keeps the take', (ms) => {
  expect(run(start, tick(ms), stop)).toStrictEqual({ state: 'stopped', elapsedMs: ms });
});

test('interrupt after 15 s keeps the take', () => {
  expect(run(start, tick(15_000), interrupt)).toStrictEqual({ state: 'stopped', elapsedMs: 15_000 });
  expect(run(start, tick(20_000), interrupt)).toStrictEqual({ state: 'stopped', elapsedMs: 20_000 });
});

test.each([0, 19_999, -1, NaN])('a tick of %d after 20 s does not shorten the take', (ms) => {
  expect(run(start, tick(20_000), tick(ms), interrupt)).toStrictEqual({ state: 'stopped', elapsedMs: 20_000 });
});

test.each([tick(20_000), tick(300_000), stop, interrupt])('ready ignores %o', (event) => {
  expect(reduce(READY, event)).toBe(READY);
});

test('start while recording does not restart the take', () => {
  const recording = run(start, tick(20_000));
  expect(reduce(recording, start)).toBe(recording);
});

describe.each([
  ['stopped', run(start, tick(20_000), stop)],
  ['stopped at the maximum', run(start, tick(300_000))],
  ['discarded', run(start, tick(5_000), stop)],
])('%s', (_name, ended) => {
  test.each([tick(0), tick(20_500), tick(300_000), stop, interrupt])('ignores %o', (event) => {
    expect(reduce(ended, event)).toBe(ended);
  });

  test('start begins a new take with nothing left over', () => {
    expect(reduce(ended, start)).toStrictEqual({ state: 'recording', elapsedMs: 0 });
  });
});

test('reduce does not change the machine it is given', () => {
  const frozen: Machine = Object.freeze({ state: 'recording', elapsedMs: 20_000 });
  for (const event of [tick(21_000), tick(300_000), stop, interrupt]) expect(reduce(frozen, event)).not.toBe(frozen);
  expect(frozen).toStrictEqual({ state: 'recording', elapsedMs: 20_000 });
});
