// The recorder hook against a stand-in for expo-audio. The stand-in copies what
// expo-audio 58.0.12's source does on iOS, Android and web; no phone is involved.
import { act, cleanup, renderHook } from '@testing-library/react-native';
import type { AudioMode, RecordingStartOptions, RecordingStatus } from 'expo-audio';
import { Platform } from 'react-native';

import config from '../../app.config';
import { useRecorder } from '../../src/listen/useRecorder';

const SECOND = 1_000;

/** Every native call, in order. */
let mockCalls: string[] = [];
let mockFiles: Map<string, number>;
let mockNative: FakeRecorder;
let mockPermission: () => Promise<{ granted: boolean; canAskAgain: boolean }>;
const mockSetMode = jest.fn<Promise<void>, [Partial<AudioMode>]>();

class FakeRecorder {
  uri: string | null = null;
  metering = -30;
  listeners = new Set<(status: RecordingStatus) => void>();
  prepare: () => Promise<void> = async () => {};
  /** What the native stop does. By default the file is good. */
  onStop: () => Promise<void> = async () => this.finish();
  /** iOS can report a take as started when the microphone never opened. */
  opens = true;
  released = false;
  started: RecordingStartOptions | undefined;
  private state: 'idle' | 'prepared' | 'recording' | 'paused' = 'idle';
  private since = 0;
  private held = 0;
  private takes = 0;
  private limit: ReturnType<typeof setTimeout> | undefined;

  get isRecording() {
    this.check();
    return this.state === 'recording';
  }
  private check() {
    if (this.released) throw new Error('The shared object was released');
  }
  private duration() {
    return this.held + (this.state === 'recording' ? performance.now() - this.since : 0);
  }
  async prepareToRecordAsync() {
    mockCalls.push('prepare');
    await this.prepare();
    this.state = 'prepared';
    if (Platform.OS !== 'web') {
      this.uri = `file:///cache/take-${++this.takes}.m4a`;
      mockFiles.set(this.uri, 0);
    }
  }
  record(options?: RecordingStartOptions) {
    mockCalls.push('record');
    this.started = options;
    if (!this.opens) return;
    // A file under way has bytes long before it is complete.
    if (this.uri?.startsWith('file:')) mockFiles.set(this.uri, 500);
    this.state = 'recording';
    this.since = performance.now();
    this.held = 0;
    // Native: it runs whether or not JavaScript timers do.
    if (options?.forDuration) this.limit = setTimeout(() => this.finish(), options.forDuration * SECOND);
  }
  getStatus() {
    this.check();
    const isRecording = this.state === 'recording';
    return { isRecording, durationMillis: this.duration(), metering: this.metering, url: this.uri };
  }
  addListener(_name: string, listener: (status: RecordingStatus) => void) {
    this.listeners.add(listener);
    return { remove: () => this.listeners.delete(listener) };
  }
  async stop() {
    mockCalls.push('stop');
    this.check();
    await this.onStop();
  }
  emit(status: Partial<RecordingStatus>) {
    const full = { id: 'r', isFinished: true, hasError: false, error: null, url: null, ...status };
    this.listeners.forEach((listener) => listener(full));
  }
  /** The recorder ends and reports it: after stop(), at its limit, or from Android's notification. */
  finish(bytes = 1_000) {
    clearTimeout(this.limit);
    if (Platform.OS === 'web') this.uri = `blob:take-${++this.takes}`;
    mockFiles.set(this.uri!, bytes);
    this.state = 'idle';
    this.held = 0;
    this.emit({ url: this.uri });
  }
  /** iOS: paused by the system, with no event. */
  interrupt() {
    this.held = this.duration();
    this.state = 'paused';
    clearTimeout(this.limit);
  }
  /** iOS: the media services restart, and the recorder re-prepares itself on a new file. */
  resetMediaServices() {
    clearTimeout(this.limit);
    this.state = 'prepared';
    this.held = 0;
    this.uri = 'file:///cache/after-reset.m4a';
    this.emit({ mediaServicesDidReset: true });
  }
}

jest.mock('expo-audio', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    RecordingPresets: jest.requireActual('expo-audio/src/RecordingConstants').RecordingPresets,
    useAudioRecorder: (options: unknown) => {
      mockOptions(options);
      // expo-audio's own hook releases the native recorder on unmount.
      useEffect(
        () => () => {
          mockNative.released = true;
        },
        [],
      );
      return mockNative;
    },
    requestRecordingPermissionsAsync: () => {
      mockCalls.push('permission');
      return mockPermission();
    },
    setAudioModeAsync: (mode: Partial<AudioMode>) => {
      mockCalls.push(mode.allowsRecording ? 'mode on' : 'mode off');
      return mockSetMode(mode);
    },
    setIsAudioActiveAsync: async (active: boolean) => {
      mockCalls.push(active ? 'session on' : 'session off');
    },
  };
});
const mockOptions = jest.fn();

jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get size() {
      if (!this.exists) throw new Error('no such file');
      return mockFiles.get(this.uri);
    }
    delete() {
      if (!mockFiles.delete(this.uri)) throw new Error('no such file');
    }
  },
}));

const revoke = jest.fn((uri: string) => void mockFiles.delete(uri));

beforeEach(() => {
  jest.useFakeTimers();
  // As on a phone, where the clock is far from 0 when a take starts.
  jest.advanceTimersByTime(3_600_000);
  mockCalls = [];
  mockFiles = new Map();
  mockNative = new FakeRecorder();
  mockPermission = async () => ({ granted: true, canAskAgain: true });
  mockSetMode.mockReset().mockResolvedValue(undefined);
  mockOptions.mockReset();
  revoke.mockClear();
  URL.revokeObjectURL = revoke;
});
afterEach(async () => {
  // The next test's start waits for this one's take to let go.
  await cleanup();
  await jest.advanceTimersByTimeAsync(20 * SECOND);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const pass = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
const onWeb = () => jest.replaceProperty(Platform, 'OS', 'web');

/** Android stops JavaScript timers while the screen is locked. Native time still passes. */
function stallTimers() {
  jest.spyOn(global, 'setInterval').mockImplementation(() => 0 as never);
}

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function open() {
  const { result, unmount } = await renderHook(() => useRecorder());
  return {
    get now() {
      return result.current;
    },
    unmount,
    start: () => act(() => result.current.start()),
    stop: () => act(() => result.current.stop()),
    /** A tap that does not wait for what it starts. */
    tap: (what: 'start' | 'stop') => act(async () => void result.current[what]()),
  };
}

async function recording(ms = 0) {
  const recorder = await open();
  await recorder.start();
  if (ms) await pass(ms);
  return recorder;
}

describe('app config', () => {
  test('app config declares background recording on both platforms', () => {
    expect(config.plugins).toContainEqual([
      'expo-audio',
      {
        microphonePermission: 'Magora listens to the place around you to hear who is singing.',
        enableBackgroundRecording: true,
      },
    ]);
    expect(config.ios?.infoPlist?.UIBackgroundModes).toContain('audio');
  });
});

describe('starting', () => {
  test('nothing touches the microphone before start', async () => {
    const recorder = await open();
    expect(recorder.now).toMatchObject({
      machine: { state: 'ready', elapsedMs: 0 },
      level: 0,
      uri: null,
      problem: null,
    });
    expect(mockCalls).toEqual([]);
  });

  test('start sets the background audio mode', async () => {
    const recorder = await recording();
    expect(mockSetMode).toHaveBeenCalledWith(
      // iOS refuses to record unless playsInSilentMode is also set.
      {
        allowsRecording: true,
        allowsBackgroundRecording: true,
        playsInSilentMode: true,
        interruptionMode: 'doNotMix',
      },
    );
    // Android picks its foreground service from the mode, so the mode comes first.
    expect(mockCalls).toEqual(['permission', 'mode on', 'prepare', 'record']);
    expect(recorder.now.machine).toEqual({ state: 'recording', elapsedMs: 0 });
  });

  test('the native recorder is given the 5 min limit', async () => {
    await recording();
    expect(mockNative.started).toEqual({ forDuration: 300 });
  });

  test('records m4a on phones and webm on web, well under 25 MiB', async () => {
    await open();
    const options = mockOptions.mock.calls[0][0];
    expect(options).toMatchObject({
      extension: '.m4a',
      isMeteringEnabled: true,
      android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
      ios: { outputFormat: 'aac ' },
      web: { mimeType: 'audio/webm' },
    });
    for (const bitsPerSecond of [options.bitRate, options.web.bitsPerSecond]) {
      expect((bitsPerSecond / 8) * 300).toBeLessThan((25 * 1024 * 1024) / 2);
    }
  });

  test.each([
    ['permission-denied', true],
    ['permission-blocked', false],
  ])('a refused microphone gives %s', async (problem, canAskAgain) => {
    mockPermission = async () => ({ granted: false, canAskAgain });
    const recorder = await recording();
    expect(recorder.now).toMatchObject({ problem, machine: { state: 'ready' }, uri: null });
    expect(mockCalls).toEqual(['permission']);
  });

  test('start works after the microphone is allowed, and clears the problem', async () => {
    mockPermission = async () => ({ granted: false, canAskAgain: true });
    const recorder = await recording();
    mockPermission = async () => ({ granted: true, canAskAgain: true });
    await recorder.start();
    expect(recorder.now).toMatchObject({ problem: null, machine: { state: 'recording' } });
  });

  test.each<[string, () => void]>([
    ['the permission request fails', () => (mockPermission = () => Promise.reject(new Error('x')))],
    ['the audio mode is refused', () => mockSetMode.mockRejectedValueOnce(new Error('in a call'))],
    ['prepare fails', () => (mockNative.prepare = () => Promise.reject(new Error('in a call')))],
    ['the microphone never opens', () => (mockNative.opens = false)],
  ])('start-failed when %s', async (_name, fail) => {
    fail();
    const recorder = await open();
    await recorder.tap('start');
    await pass(2 * SECOND);
    expect(recorder.now).toMatchObject({ problem: 'start-failed', machine: { state: 'ready' }, uri: null });
    expect(mockFiles.size).toBe(0);
    if (mockCalls.includes('mode on')) expect(mockCalls.at(-1)).toBe('mode off');
  });

  test('a failed start leaves the take before it alone', async () => {
    const recorder = await recording(20 * SECOND);
    await recorder.stop();
    const { uri, machine } = recorder.now;
    mockNative.prepare = () => Promise.reject(new Error('x'));
    await recorder.tap('start');
    await pass(2 * SECOND);
    expect(recorder.now).toMatchObject({ uri, machine, problem: 'start-failed' });
    expect(mockFiles.has(uri!)).toBe(true);
  });

  test('start tapped twice makes one take', async () => {
    const recorder = await open();
    await act(async () => {
      await Promise.all([recorder.now.start(), recorder.now.start()]);
    });
    await recorder.start();
    expect(mockCalls.filter((call) => call === 'record')).toHaveLength(1);
  });

  test('stop while start is preparing means nothing is recorded', async () => {
    const gate = deferred();
    mockNative.prepare = () => gate.promise;
    const recorder = await open();
    await recorder.tap('start');
    await recorder.tap('stop');
    await act(async () => gate.resolve());
    await pass(2 * SECOND);
    expect(recorder.now).toMatchObject({ machine: { state: 'ready' }, uri: null, problem: null });
    expect(mockCalls).not.toContain('record');
    expect(mockCalls.at(-1)).toBe('mode off');
    expect(mockFiles.size).toBe(0);

    await recorder.start();
    expect(recorder.now.machine.state).toBe('recording');
  });

  test('a start after a cancelled one waits until that has left recording mode', async () => {
    const gate = deferred();
    mockNative.prepare = () => gate.promise;
    const recorder = await open();
    await recorder.tap('start');
    await recorder.tap('stop');
    await recorder.tap('start');
    await act(async () => gate.resolve());
    await pass(2 * SECOND);
    expect(mockCalls.filter((call) => call.startsWith('mode'))).toEqual(['mode on', 'mode off', 'mode on']);
    expect(recorder.now.machine.state).toBe('recording');
  });

  test('Android: start works at once after a cancelled one', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const gate = deferred();
    mockNative.prepare = () => gate.promise;
    // Stopping a recorder that never started reports a failure there.
    mockNative.onStop = async () => mockNative.emit({ hasError: true, error: 'x' });
    const recorder = await open();
    await recorder.tap('start');
    await recorder.tap('stop');
    await recorder.tap('start');
    await act(async () => gate.resolve());
    await pass(0);
    expect(recorder.now).toMatchObject({ machine: { state: 'recording' }, problem: null });
  });

  test('stop during the permission question means nothing is recorded', async () => {
    const gate = deferred();
    mockPermission = () => gate.promise.then(() => ({ granted: true, canAskAgain: true }));
    const recorder = await open();
    await recorder.tap('start');
    await recorder.tap('stop');
    await act(async () => gate.resolve());
    await pass(2 * SECOND);
    expect(mockCalls).toEqual(['permission']);
    expect(recorder.now.machine.state).toBe('ready');
  });
});

describe('recording', () => {
  test('time and level follow the recorder', async () => {
    const recorder = await recording();
    mockNative.metering = -30;
    await pass(2 * SECOND);
    expect(recorder.now.machine.elapsedMs).toBeGreaterThanOrEqual(1_500);
    expect(recorder.now.level).toBeCloseTo(0.5);
    mockNative.metering = -160;
    await pass(SECOND);
    expect(recorder.now.level).toBe(0);
    mockNative.metering = 3;
    await pass(SECOND);
    expect(recorder.now.level).toBe(1);
  });

  test('uri is null until the take is finished and kept', async () => {
    const recorder = await recording(20 * SECOND);
    expect(recorder.now.uri).toBeNull();
    const gate = deferred();
    mockNative.onStop = async () => {
      await gate.promise;
      mockNative.finish();
    };
    await recorder.tap('stop');
    expect(recorder.now).toMatchObject({ machine: { state: 'stopped' }, uri: null, problem: null });
    await act(async () => gate.resolve());
    expect(recorder.now).toMatchObject({ uri: 'file:///cache/take-1.m4a', level: 0, problem: null });
  });

  test.each(['ios', 'android', 'web'] as const)('a finished event that comes after the stop: %s', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    const recorder = await recording(20 * SECOND);
    mockNative.onStop = async () => void setTimeout(() => mockNative.finish(), 300);
    await recorder.tap('stop');
    expect(recorder.now.uri).toBeNull();
    await pass(SECOND);
    expect(recorder.now).toMatchObject({ uri: expect.stringContaining('take-1'), problem: null });
  });

  test('stop resolves only once the take is saved, even if recording mode cannot be left', async () => {
    const recorder = await recording(20 * SECOND);
    const gate = deferred();
    mockNative.onStop = () => gate.promise.then(() => mockNative.finish());
    mockSetMode.mockRejectedValue(new Error('x'));
    const done = jest.fn();
    await act(async () => void recorder.now.stop().then(done));
    expect(done).not.toHaveBeenCalled();
    await act(async () => gate.resolve());
    expect(done).toHaveBeenCalled();
    expect(recorder.now.uri).not.toBeNull();
  });

  test('the final length is read before the native stop, so 15.1 s is kept', async () => {
    const recorder = await recording(14.9 * SECOND);
    // Between two polls: only the read at stop can see these last 200 ms.
    stallTimers();
    await pass(200);
    await recorder.stop();
    expect(recorder.now.machine).toEqual({ state: 'stopped', elapsedMs: 15_100 });
    expect(recorder.now.uri).not.toBeNull();
  });

  test('a take that ends the moment it starts is still a take', async () => {
    const record = mockNative.record.bind(mockNative);
    mockNative.record = (options) => {
      record(options);
      void Promise.resolve().then(() => mockNative.finish());
    };
    const recorder = await recording();
    expect(recorder.now.machine).toMatchObject({ state: 'discarded', reason: 'too-short' });
    expect(mockCalls.at(-1)).toBe('mode off');
  });

  test('a take under 15 s is discarded and its file deleted', async () => {
    const recorder = await recording(5 * SECOND);
    await recorder.stop();
    expect(recorder.now).toMatchObject({
      machine: { state: 'discarded', reason: 'too-short' },
      uri: null,
      problem: null,
    });
    expect(mockFiles.size).toBe(0);
  });

  test('stop leaves recording mode, and gives the sound back to other apps first', async () => {
    const recorder = await recording(20 * SECOND);
    await recorder.stop();
    expect(mockCalls.slice(-3)).toEqual(['stop', 'session off', 'mode off']);
    expect(mockSetMode).toHaveBeenLastCalledWith(
      expect.objectContaining({
        allowsRecording: false,
        allowsBackgroundRecording: false,
        interruptionMode: 'mixWithOthers',
      }),
    );
  });

  test('Android keeps its players enabled: no audio session is held there', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const recorder = await recording(20 * SECOND);
    await recorder.stop();
    expect(mockCalls.slice(-2)).toEqual(['stop', 'mode off']);
  });

  test('stop with no take does nothing', async () => {
    const recorder = await open();
    await recorder.stop();
    expect(mockCalls).toEqual([]);
  });

  test('a new start clears uri, and keeps the last file for whoever is sending it', async () => {
    const recorder = await recording(20 * SECOND);
    await recorder.stop();
    const first = recorder.now.uri!;
    await recorder.start();
    expect(recorder.now).toMatchObject({ uri: null, machine: { state: 'recording', elapsedMs: 0 } });
    expect(mockFiles.has(first)).toBe(true);
    await pass(20 * SECOND);
    await recorder.stop();
    expect(recorder.now.uri).toBe('file:///cache/take-2.m4a');
  });

  test('a start tapped while the last take is finishing waits for it', async () => {
    const recorder = await recording(5 * SECOND);
    const gate = deferred();
    mockNative.onStop = async () => {
      await gate.promise;
      mockNative.finish();
    };
    await recorder.tap('stop');
    await recorder.tap('start');
    expect(mockCalls.filter((call) => call === 'prepare')).toHaveLength(1);
    await act(async () => gate.resolve());
    await pass(0);
    expect(mockCalls.slice(-5)).toEqual(['mode off', 'permission', 'mode on', 'prepare', 'record']);
    expect(recorder.now.machine.state).toBe('recording');
  });

  test('events from a finished take do not reach the next one', async () => {
    const recorder = await recording(20 * SECOND);
    const late = [...mockNative.listeners];
    await recorder.stop();
    await recorder.start();
    await pass(SECOND);
    await act(async () =>
      late.forEach((listener) =>
        listener({ id: 'r', isFinished: true, hasError: true, error: 'x', url: null }),
      ),
    );
    expect(recorder.now).toMatchObject({ machine: { state: 'recording' }, problem: null });
    expect(mockNative.listeners.size).toBe(1);
  });
});

describe('ended by the phone', () => {
  test.each([
    [20, 'stopped'],
    [5, 'discarded'],
  ])('an OS interruption dispatches interrupt: at %i s the take is %s', async (seconds, state) => {
    const recorder = await recording(seconds * SECOND);
    await act(async () => mockNative.interrupt());
    await pass(2 * SECOND);
    expect(recorder.now.machine).toMatchObject({ state, elapsedMs: seconds * SECOND });
    // Stopped for good, so iOS cannot resume it when the call ends.
    expect(mockCalls).toContain('stop');
    expect(recorder.now.uri).toBe(state === 'stopped' ? 'file:///cache/take-1.m4a' : null);
    expect(recorder.now.problem).toBeNull();
  });

  test('an interrupted take is kept when iOS sends no finished event', async () => {
    const recorder = await recording(20 * SECOND);
    mockNative.onStop = async () => void mockFiles.set(mockNative.uri!, 1_000);
    await act(async () => mockNative.interrupt());
    await pass(3 * SECOND);
    expect(recorder.now).toMatchObject({ uri: 'file:///cache/take-1.m4a', problem: null });
  });

  test('the 5 min limit ends the take with max-length', async () => {
    const recorder = await recording(301 * SECOND);
    await pass(2 * SECOND);
    expect(recorder.now.machine).toMatchObject({ state: 'stopped', reason: 'max-length' });
    expect(recorder.now.uri).not.toBeNull();
    expect(mockCalls.at(-1)).toBe('mode off');
  });

  // Android stops on two threads without a lock: while its own stop is under way it
  // still says it is recording, and a second stop fails and reports that first.
  test.each([
    ['the poll sees 5 min', 300 * SECOND],
    ['stop is tapped just before', 299.95 * SECOND],
  ])('a take ending at the limit is not stopped twice: %s', async (_name, ms) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const finish = mockNative.finish.bind(mockNative);
    mockNative.finish = () => void setTimeout(finish, 100);
    mockNative.onStop = async () => mockNative.emit({ hasError: true, error: 'x' });
    const recorder = await recording(ms);
    await recorder.tap('stop');
    await pass(3 * SECOND);
    expect(recorder.now).toMatchObject({ machine: { state: 'stopped' }, problem: null });
    expect(recorder.now.uri).not.toBeNull();
  });

  test('the take is still stopped if the native limit never fires', async () => {
    mockNative.finish = () => {};
    mockNative.onStop = async () => FakeRecorder.prototype.finish.call(mockNative);
    const recorder = await recording(303 * SECOND);
    expect(recorder.now.machine).toMatchObject({ state: 'stopped', reason: 'max-length' });
    expect(recorder.now.uri).not.toBeNull();
    expect(mockCalls).toContain('stop');
  });

  test('Android: a stop with no finished event is not trusted', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const recorder = await recording(20 * SECOND);
    mockNative.onStop = async () => void mockFiles.set(mockNative.uri!, 1_000);
    await recorder.tap('stop');
    await pass(6 * SECOND);
    expect(recorder.now).toMatchObject({ uri: null, problem: 'take-lost' });
  });

  test('a start queued behind a take that is then lost shows the loss instead of recording', async () => {
    const recorder = await recording(20 * SECOND);
    const gate = deferred();
    mockNative.onStop = () => gate.promise.then(() => mockNative.emit({ hasError: true }));
    await recorder.tap('stop');
    await recorder.tap('start');
    await act(async () => gate.resolve());
    await pass(SECOND);
    expect(recorder.now).toMatchObject({ machine: { state: 'stopped' }, uri: null, problem: 'take-lost' });
    mockNative.onStop = async () => mockNative.finish();
    await recorder.start();
    expect(recorder.now).toMatchObject({ machine: { state: 'recording' }, problem: null });
  });

  test('the 5 min limit works in the background with timers stalled (Android, screen locked)', async () => {
    stallTimers();
    const recorder = await recording(300 * SECOND);
    expect(recorder.now.machine).toEqual({ state: 'stopped', elapsedMs: 300_000, reason: 'max-length' });
    expect(recorder.now.uri).not.toBeNull();
  });

  test('a native limit that fires just early is still max-length', async () => {
    stallTimers();
    const recorder = await recording(299.9 * SECOND);
    await act(async () => mockNative.finish());
    expect(recorder.now.machine).toEqual({ state: 'stopped', elapsedMs: 300_000, reason: 'max-length' });
  });

  test('a stop just before the limit keeps its own length', async () => {
    const recorder = await recording(299.5 * SECOND);
    await recorder.tap('stop');
    expect(recorder.now.machine).toEqual({ state: 'stopped', elapsedMs: 299_500 });
    await pass(3 * SECOND);
    expect(recorder.now.uri).not.toBeNull();
  });

  test("Android's Stop notification keeps a long take though timers stalled", async () => {
    stallTimers();
    const recorder = await recording(120 * SECOND);
    await act(async () => mockNative.finish());
    await pass(0);
    expect(recorder.now.machine).toEqual({ state: 'stopped', elapsedMs: 120_000 });
    expect(recorder.now.uri).not.toBeNull();
  });

  test.each<[string, () => void]>([
    ['the media services reset', () => mockNative.resetMediaServices()],
    ['the recorder reports an error', () => mockNative.emit({ hasError: true, error: 'x' })],
  ])('take-lost when %s, never a uri', async (_name, happen) => {
    const recorder = await recording(20 * SECOND);
    await act(async () => happen());
    await pass(2 * SECOND);
    expect(recorder.now).toMatchObject({ machine: { state: 'stopped' }, uri: null, problem: 'take-lost' });
    expect(mockFiles.has('file:///cache/take-1.m4a')).toBe(false);
  });

  test.each<[string, () => Promise<void>]>([
    ['the native stop fails (Android)', async () => mockNative.emit({ hasError: true, error: 'x' })],
    ['the file is empty', async () => mockNative.finish(0)],
    ['iOS reports the error just after the stop', async () => void setTimeout(() => mockNative.emit({ hasError: true }), 300)],
    ['the native stop rejects', () => Promise.reject(new Error('x'))],
    ['the native stop never answers', () => new Promise(() => {})],
  ])('take-lost when %s', async (_name, onStop) => {
    const recorder = await recording(20 * SECOND);
    mockNative.onStop = onStop;
    await recorder.tap('stop');
    await pass(20 * SECOND);
    expect(recorder.now).toMatchObject({ uri: null, problem: 'take-lost' });
    expect(mockCalls.at(-1)).toBe('mode off');
    mockNative.onStop = async () => mockNative.finish();
    await recorder.start();
    expect(recorder.now).toMatchObject({ problem: null, machine: { state: 'recording' } });
  });

  // A recorder in a bad state can throw from any call. That must not leave the
  // microphone on, or block later takes.
  test.each<[string, () => void]>([
    ['its status', () => (mockNative.getStatus = () => { throw new Error('x'); })],
    ['whether it is recording', () => Object.defineProperty(mockNative, 'isRecording', { get() { throw new Error('x'); } })],
  ])('a recorder that cannot tell %s ends the take, judged by the clock', async (_name, breakIt) => {
    const recorder = await recording(20 * SECOND);
    breakIt();
    await pass(3 * SECOND);
    expect(recorder.now.machine.state).toBe('stopped');
    expect(recorder.now.uri).not.toBeNull();
    expect(mockCalls).toContain('stop');
    expect(mockCalls.at(-1)).toBe('mode off');
  });

  test('an error while letting go costs neither the take nor the next one', async () => {
    const add = mockNative.addListener.bind(mockNative);
    mockNative.addListener = (name, listener) => {
      add(name, listener);
      return { remove: () => { throw new Error('x'); } };
    };
    const recorder = await recording(20 * SECOND);
    await recorder.stop();
    expect(recorder.now).toMatchObject({ uri: 'file:///cache/take-1.m4a', problem: null });
    expect(mockCalls.at(-1)).toBe('mode off');
    await recorder.start();
    expect(recorder.now.machine.state).toBe('recording');
  });

  test('a short take that also fails to save is only too short', async () => {
    const recorder = await recording(5 * SECOND);
    mockNative.onStop = async () => mockNative.emit({ hasError: true });
    await recorder.stop();
    expect(recorder.now).toMatchObject({ machine: { state: 'discarded' }, problem: null });
  });
});

describe('unmounting', () => {
  test('mid-recording stops the microphone, deletes the file and leaves recording mode', async () => {
    const recorder = await recording(20 * SECOND);
    await recorder.unmount();
    await pass(2 * SECOND);
    expect(mockCalls).toContain('stop');
    expect(mockCalls.at(-1)).toBe('mode off');
    expect(mockFiles.size).toBe(0);
    expect(mockNative.listeners.size).toBe(0);
  });

  // The audio mode is the whole app's: leaving it late would pause or cut the new take.
  test.each(['ios', 'android'] as const)('a new screen records only after the old one let go: %s', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    const old = await recording(20 * SECOND);
    // Released at once, so no finished event reaches JavaScript.
    mockNative.onStop = () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('x')), 200));
    await old.unmount();
    mockNative = new FakeRecorder();
    mockCalls = [];
    const next = await open();
    await next.tap('start');
    await pass(SECOND);
    expect(mockCalls.filter((call) => call.startsWith('mode'))).toEqual(['mode off', 'mode on']);
    expect(next.now.machine.state).toBe('recording');
  });

  test.each([
    ['recording', false],
    ['still starting', true],
  ])('a second screen cannot record while the first is %s', async (_name, starting) => {
    const gate = deferred();
    if (starting) mockNative.prepare = () => gate.promise;
    const first = await open();
    const firstNative = mockNative;
    await first.tap('start');
    mockNative = new FakeRecorder();
    const second = await open();
    await second.tap('start');
    await act(async () => gate.resolve());
    await pass(20 * SECOND);
    expect(second.now).toMatchObject({ machine: { state: 'ready' }, problem: 'start-failed' });
    expect(first.now.machine.state).toBe('recording');
    expect(firstNative.isRecording).toBe(true);
    expect(mockCalls.filter((call) => call === 'record')).toHaveLength(1);
    expect(mockCalls).not.toContain('mode off');

    await first.stop();
    expect(first.now.uri).not.toBeNull();
    await second.start();
    expect(second.now).toMatchObject({ machine: { state: 'recording' }, problem: null });
  });

  test.each([
    ['just before', ['next', 'first']],
    ['just after', ['first', 'next']],
  ])('a second screen started %s the first one stops waits for its cleanup', async (_name, order) => {
    const first = await recording(20 * SECOND);
    const gate = deferred();
    const firstNative = mockNative;
    firstNative.onStop = () => gate.promise.then(() => firstNative.finish());
    mockNative = new FakeRecorder();
    const second = await open();
    mockCalls = [];
    // In one turn, so neither has got anywhere when the other is called.
    await act(async () => {
      for (const who of order) void (who === 'first' ? first.now.stop() : second.now.start());
    });
    await pass(SECOND);
    expect(mockCalls).toEqual(['stop']);
    await act(async () => gate.resolve());
    await pass(SECOND);
    expect(mockCalls.filter((call) => call.startsWith('mode'))).toEqual(['mode off', 'mode on']);
    expect(first.now.uri).not.toBeNull();
    expect(second.now).toMatchObject({ machine: { state: 'recording' }, problem: null });
  });

  // Android: releasing the recorder cancels the time limit on its own prepare.
  test.each<[string, ('start' | 'stop')[]]>([
    ['', []],
    [' after a cancel', ['stop']],
    [' after a cancel and another start', ['stop', 'start']],
  ])('while a prepare never answers%s does not block the next screen', async (_name, taps) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockNative.prepare = () => new Promise(() => {});
    const old = await open();
    await old.tap('start');
    for (const tap of taps) await old.tap(tap);
    await old.unmount();
    mockNative = new FakeRecorder();
    mockCalls = [];
    const next = await open();
    await next.tap('start');
    await pass(2 * SECOND);
    expect(next.now).toMatchObject({ machine: { state: 'recording' }, problem: null });
    expect(mockCalls).toEqual(['mode off', 'permission', 'mode on', 'prepare', 'record']);
  });

  // Every gap between the queued start's own waits, one microtask at a time.
  test('a first screen that stops at any point in a second start is waited for or refuses it', async () => {
    for (let ticks = 0; ticks <= 12; ticks++) {
      mockNative = new FakeRecorder();
      const first = await recording(20 * SECOND);
      const gate = deferred();
      const firstNative = mockNative;
      firstNative.onStop = () => gate.promise.then(() => firstNative.finish());
      mockNative = new FakeRecorder();
      const second = await open();
      mockCalls = [];
      await act(async () => {
        void second.now.start();
        for (let i = 0; i < ticks; i++) await Promise.resolve();
        void first.now.stop();
      });
      await pass(SECOND);
      expect([ticks, mockCalls]).toEqual([ticks, ['stop']]);
      await act(async () => gate.resolve());
      await pass(SECOND);
      const { machine, problem } = second.now;
      expect([ticks, machine.state, problem]).toEqual(
        problem ? [ticks, 'ready', 'start-failed'] : [ticks, 'recording', null],
      );
      await first.unmount();
      await second.unmount();
      await pass(6 * SECOND);
    }
  });

  test('a lost take is still reported when another screen has the microphone next', async () => {
    const first = await recording(20 * SECOND);
    mockNative.onStop = () => Promise.reject(new Error('x'));
    mockNative = new FakeRecorder();
    const second = await open();
    await act(async () => {
      void first.now.stop();
      void second.now.start();
      void first.now.start();
    });
    await pass(3 * SECOND);
    expect(second.now.machine.state).toBe('recording');
    expect(first.now).toMatchObject({ machine: { state: 'stopped' }, uri: null, problem: 'take-lost' });
  });

  test('while a prepare still finishing holds the next screen up only briefly', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const gate = deferred();
    mockNative.prepare = () => gate.promise;
    // Released, so stop fails and no finished event comes.
    mockNative.onStop = () => Promise.reject(new Error('x'));
    const old = await open();
    await old.tap('start');
    await old.unmount();
    await act(async () => gate.resolve());
    mockNative = new FakeRecorder();
    const next = await open();
    await next.tap('start');
    await pass(SECOND);
    expect(next.now.machine.state).toBe('recording');
  });

  test('while start is preparing records nothing', async () => {
    const gate = deferred();
    mockNative.prepare = () => gate.promise;
    const recorder = await open();
    await recorder.tap('start');
    await recorder.unmount();
    await act(async () => gate.resolve());
    await pass(2 * SECOND);
    expect(mockCalls).not.toContain('record');
    expect(mockCalls.at(-1)).toBe('mode off');
    expect(mockFiles.size).toBe(0);
  });

  test('while a take is being saved deletes it, as nobody can send it', async () => {
    const recorder = await recording(20 * SECOND);
    const gate = deferred();
    mockNative.onStop = async () => {
      await gate.promise;
      mockNative.finish();
    };
    await recorder.tap('stop');
    await recorder.unmount();
    await act(async () => gate.resolve());
    await pass(2 * SECOND);
    expect(mockFiles.size).toBe(0);
    expect(mockCalls.at(-1)).toBe('mode off');
  });

  test('after a kept take leaves its file for the upload', async () => {
    const recorder = await recording(20 * SECOND);
    await recorder.stop();
    const { uri } = recorder.now;
    await recorder.unmount();
    await pass(2 * SECOND);
    expect(mockFiles.has(uri!)).toBe(true);
  });
});

describe('web', () => {
  test('uri is the blob made at stop', async () => {
    onWeb();
    const recorder = await recording(20 * SECOND);
    await recorder.stop();
    expect(recorder.now).toMatchObject({ uri: 'blob:take-1', problem: null });
    expect(revoke).not.toHaveBeenCalled();
  });

  test("a second take never gets the first one's blob", async () => {
    onWeb();
    const recorder = await recording(20 * SECOND);
    await recorder.stop();
    await recorder.start();
    await pass(20 * SECOND);
    // The browser ended the recorder, so its data never comes.
    mockNative.onStop = () => new Promise(() => {});
    await recorder.tap('stop');
    await pass(20 * SECOND);
    expect(recorder.now).toMatchObject({ uri: null, problem: 'take-lost' });
    // It may still be uploading.
    expect(revoke).not.toHaveBeenCalled();
  });

  test('a discarded take is revoked', async () => {
    onWeb();
    const recorder = await recording(5 * SECOND);
    await recorder.stop();
    expect(revoke).toHaveBeenCalledWith('blob:take-1');
  });

  test('stop while preparing still turns the microphone off', async () => {
    onWeb();
    const gate = deferred();
    mockNative.prepare = () => gate.promise;
    const recorder = await open();
    await recorder.tap('start');
    await recorder.tap('stop');
    await act(async () => gate.resolve());
    await pass(2 * SECOND);
    // expo-audio frees the microphone only when a started recorder stops.
    expect(mockCalls.slice(0, 5)).toEqual(['permission', 'mode on', 'prepare', 'record', 'stop']);
    expect(mockFiles.size).toBe(0);
    expect(recorder.now).toMatchObject({ machine: { state: 'ready' }, uri: null });
  });
});

test('nothing is logged: a file path is private', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    jest.spyOn(console, level).mockImplementation(() => {}),
  );
  const recorder = await recording(20 * SECOND);
  mockNative.onStop = () => Promise.reject(new Error('file:///cache/take-1.m4a'));
  await recorder.tap('stop');
  await pass(20 * SECOND);
  spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
});
