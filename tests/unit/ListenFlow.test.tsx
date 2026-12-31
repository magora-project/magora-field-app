// The Listen screens in the app's own layouts, with the recorder, the backend calls and
// the phone's location replaced. The real ones run in tests/smoke/listen.smoke.spec.ts.
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, AppState, Linking, Platform } from 'react-native';

import RootLayout from '../../app/_layout';
import TabsLayout from '../../app/(tabs)/_layout';
import Listen from '../../app/(tabs)/listen';
import SignIn from '../../app/sign-in';
import config from '../../app.config';
import { ListenError, type PollResult } from '../../src/data/listen';
import { ReadError } from '../../src/data/read';
import { onPostNews, tellPostNews } from '../../src/listen/postNews';
import type { Recorder } from '../../src/listen/useRecorder';

type Heard = NonNullable<PollResult['species']>[number];
type View = Pick<Recorder, 'machine' | 'level' | 'uri' | 'problem'>;

const mockData = {
  sendListen: jest.fn(),
  pollListen: jest.fn(),
  publishListen: jest.fn(),
  discardListen: jest.fn(),
  fetchInsight: jest.fn(),
  uploadAudio: jest.fn(),
  createListen: jest.fn(),
};
const mockDiscardPrivate = jest.fn();
/** What the server has of one Listen, as read after a discard that failed. */
const mockMyListen = jest.fn();
jest.mock('../../src/data/journal', () => ({
  ...jest.requireActual('../../src/data/journal'),
  discardPrivate: (...args: unknown[]) => mockDiscardPrivate(...args),
  myListen: (...args: unknown[]) => mockMyListen(...args),
}));
let mockIds = 0;
jest.mock('../../src/data/listen', () => {
  const calls = Object.fromEntries(
    ['sendListen', 'pollListen', 'publishListen', 'discardListen', 'fetchInsight', 'uploadAudio', 'createListen'].map((name) => [
      name,
      (...args: unknown[]) => mockData[name as keyof typeof mockData](...args),
    ]),
  );
  return { ...jest.requireActual('../../src/data/listen'), ...calls, newListenId: () => `listen-${++mockIds}` };
});

const READY: View = { machine: { state: 'ready', elapsedMs: 0 }, level: 0, uri: null, problem: null };
let mockView: View;
let mockSetView: (view: View) => void;
const mockStart = jest.fn();
const mockStop = jest.fn();
jest.mock('../../src/listen/useRecorder', () => {
  const { useState } = jest.requireActual('react');
  return {
    useRecorder: () => {
      const [view, setView] = useState(mockView);
      mockSetView = setView;
      return { ...view, start: mockStart, stop: mockStop };
    },
  };
});

type Auth = { data: { session: unknown }; error: unknown };
let mockAuthState: Auth;
let mockListeners: ((event: string, session: unknown) => void)[] = [];
const mockVerify = jest.fn();
const mockGetSession = jest.fn();
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
      signInWithOtp: async () => ({ error: null }),
      verifyOtp: (...args: unknown[]) => mockVerify(...args),
      onAuthStateChange: (listener: (event: string, session: unknown) => void) => {
        mockListeners.push(listener);
        listener('INITIAL_SESSION', mockAuthState.data.session);
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
  },
}));

const mockAskLocation = jest.fn();
const mockPosition = jest.fn();
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: () => mockAskLocation(),
  getCurrentPositionAsync: (options: unknown) => mockPosition(options),
}));

const mockDeleted: string[] = [];
jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(...[uri]: [string]) {
      this.uri = uri;
    }
    delete() {
      mockDeleted.push(this.uri);
    }
  },
}));

const sessionOf = (id: string) => ({ access_token: 'token', user: { id } });
const ME = sessionOf('me');
const signedInAs = (session: unknown): Auth => ({ data: { session }, error: null });
const WREN: Heard = { common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.82 };
const VERDIN: Heard = { common_name: 'Verdin', scientific_name: 'Auriparus flaviceps', confidence: 0.5 };
const FILE = 'file:///cache/take-1.m4a';
const SPOT = { coords: { latitude: 29.2512345, longitude: -103.2498765, accuracy: 30 } };
const NEEDS_LOCATION = "Magora needs this spot's location to hear who's here.";
const CONSENT = 'Post to the map? Your pin is rounded to about a block.';
const IS_POSTED = 'This Listen is posted, so it was not discarded.';
const NOT_CONFIRMED = 'We could not confirm that it was discarded. Check your connection, then try again.';
const STILL = "Still listening — we'll keep checking";

const none = () => null;
const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/today': none,
  '(tabs)/map': none,
  '(tabs)/listen': Listen,
  '(tabs)/places': none,
  '(tabs)/journal': none,
  'sign-in': SignIn,
};

// Past the moment in which a new screen's buttons ignore a second tap.
const flush = () => act(() => jest.advanceTimersByTimeAsync(600));
const recorder = async (change: Partial<View>) => {
  await act(async () => {
    mockView = { ...mockView, ...change };
    mockSetView(mockView);
  });
  await flush();
};
const recording = (elapsedMs = 0) => recorder({ machine: { state: 'recording', elapsedMs }, uri: null, problem: null });
/** A 20 s take ends, and its audio arrives a moment later, as useRecorder does it. */
async function record(uri = FILE) {
  await recording();
  await recording(20_000);
  await recorder({ machine: { state: 'stopped', elapsedMs: 20_000 } });
  await recorder({ uri });
}
const open = async () => {
  await renderRouter(routes, { initialUrl: '/listen' });
  await flush();
};
const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string) => {
  await flush();
  await fireEvent.press(button(name));
  await flush();
};
const title = (name: string | RegExp) => screen.getByRole('header', { name });
const spinner = () => screen.queryByRole('progressbar');
const pending = () => new Promise<never>(() => {});
const newSession = (session: unknown) => {
  mockAuthState = signedInAs(session);
  mockListeners.forEach((listener) => listener('SIGNED_IN', session));
};
const signInAs = async (session: unknown) => {
  await act(async () => newSession(session));
  await flush();
};
async function signInThroughTheScreen(session: unknown) {
  mockVerify.mockImplementation(async () => {
    newSession(session);
    return { data: { session }, error: null };
  });
  await fireEvent.changeText(screen.getByLabelText('Email'), 'a@example.invalid');
  await press('Send code');
  await fireEvent.changeText(screen.getByLabelText('Code'), '123456');
  await press('Sign in');
}

const platform = Platform.OS;
const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level));

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-29T14:00:00.000Z') });
  mockView = READY;
  mockIds = 0;
  mockListeners = [];
  mockDeleted.length = 0;
  mockAuthState = signedInAs(ME);
  mockGetSession.mockReset().mockImplementation(async () => mockAuthState);
  mockVerify.mockReset();
  mockStart.mockReset().mockResolvedValue(undefined);
  mockStop.mockReset().mockResolvedValue(undefined);
  mockAskLocation.mockReset().mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true });
  mockPosition.mockReset().mockResolvedValue(SPOT);
  mockData.sendListen.mockReset().mockResolvedValue(undefined);
  mockData.pollListen.mockReset().mockResolvedValue({ status: 'complete', species: [WREN] });
  mockData.publishListen.mockReset().mockResolvedValue(undefined);
  mockData.discardListen.mockReset().mockResolvedValue(undefined);
  mockData.fetchInsight.mockReset().mockResolvedValue(null);
  mockData.uploadAudio.mockReset().mockResolvedValue('me/listen-1.m4a');
  mockData.createListen.mockReset().mockResolvedValue(undefined);
  mockDiscardPrivate.mockReset().mockResolvedValue(undefined);
  mockMyListen.mockReset().mockRejectedValue(new ReadError('unreachable'));
  logs.forEach((spy) => spy.mockClear());
});

afterEach(() => {
  Platform.OS = platform;
  // A location, a file path and a token are private, so the flow logs nothing.
  const written = logs.flatMap((spy) => spy.mock.calls.flat().map(String)).join('\n');
  expect(written).not.toMatch(/29\.25|103\.24|file:|blob:|token/);
  jest.useRealTimers();
});

describe('recording', () => {
  test('opening Listen asks for nothing: no microphone, location or account', async () => {
    mockAuthState = signedInAs(null);
    await open();
    expect(title('Listen')).toBeTruthy();
    expect(mockStart).not.toHaveBeenCalled();
    expect(mockAskLocation).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Email')).toBeNull();
  });

  test('start shows it is starting, takes one tap, and can be cancelled', async () => {
    mockStart.mockImplementation(pending);
    await open();
    await fireEvent.press(button('Start listening'));
    expect(button('Starting…')).toBeDisabled();
    await fireEvent.press(button('Starting…'));
    expect(mockStart).toHaveBeenCalledTimes(1);
    await press('Cancel');
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(button('Start listening')).toBeEnabled();
  });

  test('a start cancelled after a lost take goes back to Ready, not to saving', async () => {
    await open();
    await recording(20_000);
    await recorder({ machine: { state: 'stopped', elapsedMs: 20_000 } });
    expect(spinner()).toBeTruthy();
    await recorder({ problem: 'take-lost' });
    expect(spinner()).toBeNull();
    // The next start clears the problem, and a cancelled one leaves nothing else.
    await recorder({ problem: null });
    expect(spinner()).toBeNull();
    expect(button('Start listening')).toBeEnabled();
  });

  test('recording shows the time and stops', async () => {
    await open();
    await recording(65_400);
    expect(title('Listening')).toBeTruthy();
    expect(screen.getByText('1:05')).toBeTruthy();
    await press('Stop');
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockAskLocation).not.toHaveBeenCalled();
  });

  test('it says a stop before 15 s keeps nothing, and why a short take was not kept', async () => {
    await open();
    await recording(5_000);
    expect(screen.getByText(/Before 15 seconds/)).toBeTruthy();
    await recording(15_000);
    expect(screen.queryByText(/Before 15 seconds/)).toBeNull();
    await recorder({ machine: { state: 'discarded', elapsedMs: 5_000, reason: 'too-short' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/under 15 seconds.*not kept/);
    expect(button('Start listening')).toBeEnabled();
    expect(mockAskLocation).not.toHaveBeenCalled();
    expect(mockData.sendListen).not.toHaveBeenCalled();
  });

  test.each([
    ['permission-denied', /needs the microphone/],
    ['permission-blocked', /Settings/],
    ['start-failed', /could not start/],
    ['take-lost', /could not be saved/],
  ] as const)('%s says what to do, and listening can start again', async (problem, message) => {
    await open();
    await recorder({ problem });
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(button('Start listening')).toBeEnabled();
  });

  test('a blocked microphone opens Settings on a phone, and never on web', async () => {
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await open();
    await recorder({ problem: 'permission-blocked' });
    await press('Open Settings');
    expect(openSettings).toHaveBeenCalledTimes(1);
    Platform.OS = 'web';
    await recorder({ problem: 'permission-blocked' });
    expect(screen.queryByRole('button', { name: 'Open Settings' })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/browser/);
  });
});

describe('sending', () => {
  test('a take is sent once, with where and when it was recorded, and its file is then deleted', async () => {
    const send = Promise.withResolvers<void>();
    mockData.sendListen.mockReturnValue(send.promise);
    await open();
    const start = new Date().toISOString();
    await recording();
    // The take's time is its start, not a later tick or when it was sent.
    jest.setSystemTime(new Date('2026-12-29T14:03:00.000Z'));
    await recording(179_000);
    await recorder({ machine: { state: 'stopped', elapsedMs: 180_000 } });
    await recorder({ uri: FILE });
    expect(title('Sending')).toBeTruthy();
    expect(mockData.sendListen.mock.calls).toEqual([
      [
        {
          id: 'listen-1',
          userId: 'me',
          uri: FILE,
          ext: 'm4a',
          lat: 29.2512345,
          lon: -103.2498765,
          detectedAt: start,
          deviceInfo: { tz_offset: new Date().getTimezoneOffset() },
        },
        expect.anything(),
      ],
    ]);
    expect(mockDeleted).toEqual([]);
    expect(mockData.pollListen).not.toHaveBeenCalled();
    await act(async () => send.resolve());
    expect(mockDeleted).toEqual([FILE]);
    expect(title('1 voice at this spot')).toBeTruthy();
  });

  test('web takes are webm', async () => {
    Platform.OS = 'web';
    const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    await open();
    await record('blob:take');
    expect(mockData.sendListen.mock.calls[0][0]).toMatchObject({ uri: 'blob:take', ext: 'webm' });
    expect(revoke).toHaveBeenCalledWith('blob:take');
  });

  test('a failed send keeps the take, and a retry sends the same one', async () => {
    mockData.sendListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be sent/);
    expect(spinner()).toBeNull();
    expect(mockDeleted).toEqual([]);
    await press('Try again');
    const [first, second] = mockData.sendListen.mock.calls;
    expect(second[0]).toEqual(first[0]);
    // The spot is where it was recorded, so it is not looked up again.
    expect(mockPosition).toHaveBeenCalledTimes(1);
    expect(mockDeleted).toEqual([FILE]);
    expect(title('1 voice at this spot')).toBeTruthy();
  });

  test('a recording that is gone offers no retry', async () => {
    mockData.sendListen.mockRejectedValue(new ListenError('no-audio', 'gone'));
    await open();
    await record();
    expect(screen.getByRole('alert')).toHaveTextContent(/recording is empty or missing/);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await press('Discard');
    expect(title('Discarded')).toBeTruthy();
  });

  test('discarding after a failed send also removes a row that did get through', async () => {
    mockData.sendListen.mockRejectedValue(new ListenError('no-answer', 'slow'));
    mockDiscardPrivate.mockRejectedValue(new ListenError('not-found', 'none'));
    mockMyListen.mockResolvedValue(null);
    await open();
    await record();
    await press('Discard');
    expect(mockDiscardPrivate).toHaveBeenCalledWith('me', 'listen-1');
    expect(mockDeleted).toEqual([FILE]);
    expect(title('Discarded')).toBeTruthy();
    // The upload may have worked, and nobody but the server can delete that.
    expect(screen.getByText(/part of the send may have worked.*may also still be on the server/)).toBeTruthy();
  });

  test('offline, a failed send can still be discarded, and it says what is not known', async () => {
    mockData.sendListen.mockRejectedValue(new TypeError('Network request failed'));
    mockDiscardPrivate.mockRejectedValue(new TypeError('Network request failed'));
    await open();
    await record();
    await press('Discard');
    expect(mockDeleted).toEqual([FILE]);
    expect(screen.getByText(/part of the send may have worked.*may also still be on the server/)).toBeTruthy();
    await press('Listen again');
    expect(button('Start listening')).toBeEnabled();
  });

  test('a second take after a finished one is a new Listen', async () => {
    await open();
    await record();
    await press('Keep it private');
    expect(title('Listen')).toBeTruthy();
    await record('file:///cache/take-2.m4a');
    expect(mockData.sendListen.mock.calls.map(([take]) => [take.id, take.uri])).toEqual([
      ['listen-1', FILE],
      ['listen-2', 'file:///cache/take-2.m4a'],
    ]);
  });
});

describe('signing in', () => {
  // Review Focus 4.
  test('signed-out record survives sign-in', async () => {
    mockAuthState = signedInAs(null);
    await open();
    await record();
    expect(mockData.sendListen).not.toHaveBeenCalled();
    await press('Sign in');
    expect(screen.getByLabelText('Email')).toBeTruthy();
    await signInThroughTheScreen(ME);
    expect(mockData.sendListen.mock.calls).toEqual([
      [expect.objectContaining({ id: 'listen-1', uri: FILE, userId: 'me', detectedAt: expect.stringMatching(/^2026-12-29T14:00:0/) }), expect.anything()],
    ]);
    expect(title('1 voice at this spot')).toBeTruthy();
  });

  test('coming back without signing in keeps the take', async () => {
    mockAuthState = signedInAs(null);
    await open();
    await record();
    await press('Sign in');
    await fireEvent.press(screen.getByRole('link', { name: 'Not now' }));
    await flush();
    expect(title("Sign in to hear who's here")).toBeTruthy();
    expect(mockDeleted).toEqual([]);
    await press('Discard');
    expect(mockDeleted).toEqual([FILE]);
    // Nothing was sent, so there is nothing to delete on the server.
    expect(mockData.discardListen).not.toHaveBeenCalled();
  });

  test('a session that cannot be read is not taken for signed out', async () => {
    await open();
    mockAuthState = { data: { session: null }, error: new Error('offline') };
    await record();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be sent/);
    mockAuthState = signedInAs(ME);
    await press('Try again');
    expect(title('1 voice at this spot')).toBeTruthy();
  });

  test('a session change after the send does not send again', async () => {
    await open();
    await record();
    // As an hourly token refresh does.
    await signInAs(sessionOf('me'));
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
    expect(title('1 voice at this spot')).toBeTruthy();
  });

  test('the Sign in button sends at once if the person turns out to be signed in', async () => {
    mockAuthState = signedInAs(null);
    await open();
    await record();
    mockAuthState = signedInAs(ME);
    await press('Sign in');
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
  });

  test('the Sign in button does not open sign-in when the session cannot be read', async () => {
    mockAuthState = signedInAs(null);
    await open();
    await record();
    mockAuthState = { data: { session: null }, error: new Error('offline') };
    await press('Sign in');
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(button('Try again')).toBeEnabled();
  });

  test('a session that never answers ends in a retry', async () => {
    mockGetSession.mockImplementation(pending);
    await open();
    await record();
    expect(spinner()).toBeTruthy();
    await act(() => jest.advanceTimersByTimeAsync(61_000));
    expect(spinner()).toBeNull();
    await flush();
    expect(button('Try again')).toBeEnabled();
  });

  test('a take waiting for its location stays with the account that recorded it', async () => {
    mockAskLocation.mockResolvedValue({ status: 'denied', granted: false, canAskAgain: true });
    await open();
    await record();
    await signInAs(sessionOf('someone-else'));
    mockAskLocation.mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true });
    await press('Allow location');
    expect(screen.getByRole('alert')).toHaveTextContent(/another account/);
    expect(mockData.sendListen).not.toHaveBeenCalled();
  });

  test('a take belongs to the account that started it', async () => {
    await open();
    await recording();
    await signInAs(sessionOf('someone-else'));
    await recording(20_000);
    await recorder({ machine: { state: 'stopped', elapsedMs: 20_000 } });
    await recorder({ uri: FILE });
    expect(screen.getByRole('alert')).toHaveTextContent(/another account/);
    expect(mockData.sendListen).not.toHaveBeenCalled();
  });

  test('a take never moves to another account', async () => {
    mockData.sendListen.mockRejectedValueOnce(new ListenError('signed-out', 'signed out'));
    await open();
    await record();
    expect(mockData.sendListen.mock.calls[0][0].userId).toBe('me');
    await signInAs(sessionOf('someone-else'));
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
    await press('Sign in');
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
    await signInThroughTheScreen(sessionOf('someone-else'));
    expect(screen.getByRole('alert')).toHaveTextContent(/another account/);
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
    await signInAs(ME);
    expect(mockData.sendListen).toHaveBeenCalledTimes(2);
    expect(mockData.sendListen.mock.calls[1][0].userId).toBe('me');
  });

  test('wrong-account from the data module asks for the other account', async () => {
    mockData.sendListen.mockRejectedValue(new ListenError('wrong-account', 'not yours'));
    await open();
    await record();
    expect(screen.getByRole('alert')).toHaveTextContent(/another account/);
    expect(button('Sign in')).toBeEnabled();
  });
});

describe('location', () => {
  // Review Focus 5.
  test('location denied never sends', async () => {
    mockAskLocation.mockResolvedValue({ status: 'denied', granted: false, canAskAgain: true });
    await open();
    await record();
    expect(screen.getByText(NEEDS_LOCATION)).toBeTruthy();
    expect(mockPosition).not.toHaveBeenCalled();
    expect(mockData.sendListen).not.toHaveBeenCalled();
    await press('Allow location');
    expect(mockAskLocation).toHaveBeenCalledTimes(2);
    expect(mockData.sendListen).not.toHaveBeenCalled();
    mockAskLocation.mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true });
    await press('Allow location');
    expect(mockData.sendListen.mock.calls).toEqual([[expect.objectContaining({ id: 'listen-1', uri: FILE }), expect.anything()]]);
  });

  test('a take waiting for its location can be discarded', async () => {
    mockAskLocation.mockResolvedValue({ status: 'denied', granted: false, canAskAgain: true });
    await open();
    await record();
    await press('Discard');
    expect(mockDeleted).toEqual([FILE]);
    expect(title('Discarded')).toBeTruthy();
    expect(mockData.sendListen).not.toHaveBeenCalled();
    expect(mockData.discardListen).not.toHaveBeenCalled();
  });

  test('denied for good opens Settings', async () => {
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    openSettings.mockClear();
    mockAskLocation.mockResolvedValue({ status: 'denied', granted: false, canAskAgain: false });
    await open();
    await record();
    expect(screen.getByText(NEEDS_LOCATION)).toBeTruthy();
    await press('Open Settings');
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(button('Allow location')).toBeEnabled();
  });

  test.each([
    ['never arrives', pending],
    ['fails', async () => Promise.reject(new Error('unavailable'))],
    ['is not a place', async () => ({ coords: { latitude: NaN, longitude: 0, accuracy: 30 } })],
    ['is a guess kilometres wide', async () => ({ coords: { ...SPOT.coords, accuracy: 25_000 } })],
    ['is an old one', async () => ({ ...SPOT, timestamp: Date.now() - 3_600_000 })],
  ])('a location that %s is never sent, and can be tried again', async (_case, position) => {
    mockPosition.mockImplementation(position);
    await open();
    await record();
    await act(() => jest.advanceTimersByTimeAsync(61_000));
    expect(spinner()).toBeNull();
    expect(mockData.sendListen).not.toHaveBeenCalled();
    mockPosition.mockImplementation(async () => SPOT);
    await press('Try again');
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
  });

  test('a discard while the location is still being found is final', async () => {
    const position = Promise.withResolvers<typeof SPOT>();
    mockPosition.mockReturnValue(position.promise);
    await open();
    await record();
    await press('Discard');
    await act(async () => position.resolve(SPOT));
    expect(title('Discarded')).toBeTruthy();
    expect(mockData.sendListen).not.toHaveBeenCalled();
  });

  test('a cached position from somewhere else is not accepted', async () => {
    await open();
    await record();
    // expo-location's web version otherwise takes one of any age.
    expect(mockPosition).toHaveBeenCalledWith(expect.objectContaining({ maximumAge: 0 }));
  });

  describe('a take that may be from somewhere else', () => {
    const state = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
    const appIs = (value: string) =>
      Object.defineProperty(AppState, 'currentState', { value, configurable: true, writable: true });
    afterEach(() => {
      Object.defineProperty(AppState, 'currentState', state);
    });

    test('ended with the phone locked: it asks before using the position', async () => {
      await open();
      appIs('background');
      await record();
      appIs('active');
      await flush();
      expect(title('Are you still where you recorded this?')).toBeTruthy();
      expect(mockAskLocation).not.toHaveBeenCalled();
      expect(mockData.sendListen).not.toHaveBeenCalled();
      await press('Yes, I am still here');
      expect(mockData.sendListen).toHaveBeenCalledTimes(1);
    });

    test('allowed long after the take: it asks, and the answer can be to discard', async () => {
      mockAskLocation.mockResolvedValue({ status: 'denied', granted: false, canAskAgain: true });
      await open();
      await record();
      mockAskLocation.mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true });
      await act(() => jest.advanceTimersByTimeAsync(3_600_000));
      await press('Allow location');
      expect(title('Are you still where you recorded this?')).toBeTruthy();
      await press('Discard');
      expect(mockData.sendListen).not.toHaveBeenCalled();
      expect(mockDeleted).toEqual([FILE]);
    });

    test('a second tap does not answer the question', async () => {
      mockPosition.mockRejectedValue(new Error('unavailable'));
      await open();
      await record();
      mockPosition.mockResolvedValue(SPOT);
      await act(() => jest.advanceTimersByTimeAsync(180_000));
      await fireEvent.press(button('Try again'));
      expect(button('Yes, I am still here')).toBeDisabled();
      await fireEvent.press(button('Yes, I am still here'));
      expect(mockData.sendListen).not.toHaveBeenCalled();
      await flush();
      expect(button('Yes, I am still here')).toBeEnabled();
    });

    test('ended long before the app could notice: it asks', async () => {
      await open();
      await recording();
      jest.setSystemTime(Date.now() + 3_600_000);
      await recorder({ machine: { state: 'stopped', elapsedMs: 20_000 } });
      await recorder({ uri: FILE });
      expect(title('Are you still where you recorded this?')).toBeTruthy();
      expect(mockData.sendListen).not.toHaveBeenCalled();
    });

    test('a full take noticed hours late: its measured length does not hide that', async () => {
      await open();
      await recording();
      jest.setSystemTime(Date.now() + 3_600_000);
      // useRecorder falls back to the clock when the native recorder has already stopped.
      await recorder({ machine: { state: 'stopped', elapsedMs: 3_600_000, reason: 'max-length' } });
      await recorder({ uri: FILE });
      expect(title('Are you still where you recorded this?')).toBeTruthy();
      expect(mockData.sendListen).not.toHaveBeenCalled();
    });

    test('ended while the app was asleep: the clock length is not taken for its end', async () => {
      await open();
      await recording();
      await recording(20_000);
      // Stopped from the notification at about 20 s, and noticed at 4 minutes.
      jest.setSystemTime(Date.now() + 240_000);
      await recorder({ machine: { state: 'stopped', elapsedMs: 240_000 } });
      await recorder({ uri: FILE });
      expect(title('Are you still where you recorded this?')).toBeTruthy();
      expect(mockData.sendListen).not.toHaveBeenCalled();
    });

    test('a permission prompt answered much later does not place the take there', async () => {
      const answer = Promise.withResolvers<unknown>();
      mockAskLocation.mockReturnValue(answer.promise);
      await open();
      await record();
      await act(() => jest.advanceTimersByTimeAsync(3_600_000));
      await act(async () => answer.resolve({ status: 'granted', granted: true, canAskAgain: true }));
      expect(title('Are you still where you recorded this?')).toBeTruthy();
      expect(mockData.sendListen).not.toHaveBeenCalled();
    });
  });

  test('a browser prompt that is ignored ends in a retry', async () => {
    Platform.OS = 'web';
    mockAskLocation.mockImplementation(pending);
    await open();
    await record('blob:take');
    await act(() => jest.advanceTimersByTimeAsync(61_000));
    await flush();
    expect(spinner()).toBeNull();
    expect(button('Try again')).toBeEnabled();
  });

  test('a rough position is sent, and the consent says how rough', async () => {
    mockPosition.mockResolvedValue({ coords: { ...SPOT.coords, accuracy: 2_000 } });
    await open();
    await record();
    expect(screen.getByText(/pin can be off by about 2 km/)).toBeTruthy();
  });

  test('a second tap on Allow location does not discard the take', async () => {
    mockAskLocation.mockResolvedValue({ status: 'denied', granted: false, canAskAgain: true });
    await open();
    await record();
    mockAskLocation.mockImplementation(pending);
    const held = button('Allow location');
    await fireEvent.press(held);
    expect(button('Discard')).toBeDisabled();
    await fireEvent.press(button('Discard'));
    expect(mockDeleted).toEqual([]);
    await flush();
    expect(button('Discard')).toBeEnabled();
  });

  test('the phone asks for location only while the app is in use', () => {
    const plugin = config.plugins!.find((entry) => entry[0] === 'expo-location') as [string, Record<string, unknown>];
    expect(plugin[1]).toEqual({
      locationWhenInUsePermission: expect.stringMatching(/hear who/),
      locationAlwaysPermission: false,
      locationAlwaysAndWhenInUsePermission: false,
      locationFullAccuracyPermission: false,
      motionUsagePermission: false,
    });
  });
});

describe('the result', () => {
  // Review Focus 3.
  test('timeout shows the keep-checking copy', async () => {
    mockData.pollListen.mockResolvedValueOnce({ status: 'timeout' }).mockResolvedValueOnce({ status: 'timeout' });
    await open();
    await record();
    expect(title(STILL)).toBeTruthy();
    expect(spinner()).toBeNull();
    expect(mockData.pollListen).toHaveBeenCalledTimes(1);
    // It does keep checking.
    await act(() => jest.advanceTimersByTimeAsync(30_000));
    expect(mockData.pollListen).toHaveBeenCalledTimes(2);
    expect(title(STILL)).toBeTruthy();
    await act(() => jest.advanceTimersByTimeAsync(30_000));
    expect(title('1 voice at this spot')).toBeTruthy();
  });

  test('a button held as the result arrives does not become the post', async () => {
    mockData.pollListen.mockResolvedValueOnce({ status: 'timeout' });
    await open();
    await record();
    await act(() => jest.advanceTimersByTimeAsync(29_000));
    const held = button('Listen again');
    await act(() => jest.advanceTimersByTimeAsync(800));
    expect(button('Post to the map')).toBeDisabled();
    expect(button('Post to the map')).not.toBe(held);
    await fireEvent.press(button('Post to the map'));
    expect(mockData.publishListen).not.toHaveBeenCalled();
  });

  test('the way back from a timeout stops the checking', async () => {
    mockData.pollListen.mockResolvedValue({ status: 'timeout' });
    await open();
    await record();
    await press('Listen again');
    expect(button('Start listening')).toBeEnabled();
    await act(() => jest.advanceTimersByTimeAsync(300_000));
    expect(mockData.pollListen).toHaveBeenCalledTimes(1);
  });

  test('failed shows a message without a spinner', async () => {
    mockData.pollListen.mockResolvedValue({ status: 'failed' });
    await open();
    await record();
    expect(title('We could not hear this one')).toBeTruthy();
    expect(spinner()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Post to the map' })).toBeNull();
    expect(button('Discard')).toBeEnabled();
    await press('Listen again');
    expect(button('Start listening')).toBeEnabled();
  });

  test('counts each confident, shown species once', async () => {
    mockData.pollListen.mockResolvedValue({
      status: 'complete',
      species: [
        VERDIN,
        WREN,
        { ...VERDIN, confidence: 0.4 },
        { common_name: 'House Finch', scientific_name: 'Haemorhous mexicanus', confidence: 0.29 },
        { common_name: 'Human vocal', scientific_name: 'Human vocal', confidence: 0.9 },
      ],
    });
    await open();
    await record();
    expect(title('2 voices at this spot')).toBeTruthy();
    expect(screen.getAllByText(/^(Cactus Wren|Verdin)$/).map((name) => name.props.children)).toEqual(['Cactus Wren', 'Verdin']);
    expect(screen.queryByText('House Finch')).toBeNull();
    expect(screen.queryByText('Human vocal')).toBeNull();
  });

  test('with no voices there is nothing to post', async () => {
    mockData.pollListen.mockResolvedValue({ status: 'complete', species: [{ ...WREN, confidence: 0.1 }] });
    await open();
    await record();
    expect(title('No voices we could name at this spot')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Post to the map' })).toBeNull();
    expect(mockData.fetchInsight).not.toHaveBeenCalled();
    await press('Discard');
    expect(mockDiscardPrivate).toHaveBeenCalledWith('me', 'listen-1');
  });

  test('an insight that comes late does not land on the next result', async () => {
    const late = Promise.withResolvers<string | null>();
    mockData.fetchInsight.mockReturnValueOnce(late.promise);
    await open();
    await record();
    await press('Keep it private');
    await record('file:///cache/take-2.m4a');
    await act(async () => late.resolve('About the first take.'));
    expect(title('1 voice at this spot')).toBeTruthy();
    expect(screen.queryByText('About the first take.')).toBeNull();
  });

  test('shows the insight when it comes, and the result without waiting for it', async () => {
    const insight = Promise.withResolvers<string | null>();
    mockData.fetchInsight.mockReturnValue(insight.promise);
    await open();
    await record();
    expect(title('1 voice at this spot')).toBeTruthy();
    await act(async () => insight.resolve('The wash is busy this morning.'));
    expect(screen.getByText('The wash is busy this morning.')).toBeTruthy();
    expect(mockData.fetchInsight).toHaveBeenCalledWith('listen-1');
  });
});

describe('posted from the Journal meanwhile', () => {
  const news = (id: string, what: 'posted' | 'maybe-posted') => act(async () => tellPostNews('journal', id, what));

  test('a result that is posted is no longer offered as private', async () => {
    await open();
    await record();
    await news('another', 'posted');
    expect(button('Keep it private')).toBeEnabled();
    await news('listen-1', 'posted');
    await flush();
    expect(title('Posted')).toBeTruthy();
    // Nobody tried to discard it.
    expect(screen.queryByText(IS_POSTED)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Keep it private' })).toBeNull();
    await press('Listen again');
    expect(button('Start listening')).toBeEnabled();
  });

  test('a result that may be posted is not called private', async () => {
    await open();
    await record();
    await news('listen-1', 'maybe-posted');
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(/may be on the map/);
    expect(screen.queryByRole('button', { name: 'Keep it private' })).toBeNull();
  });

  test('nor is one whose result this screen is still waiting for, also when that comes', async () => {
    let answer: (result: PollResult) => void = () => {};
    mockData.pollListen.mockResolvedValueOnce({ status: 'timeout' }).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    await record();
    await act(() => jest.advanceTimersByTimeAsync(31_000));
    expect(title(STILL)).toBeTruthy();
    await news('listen-1', 'posted');
    expect(title('Posted')).toBeTruthy();
    await act(async () => answer({ status: 'complete', species: [WREN] }));
    await flush();
    expect(title('Posted')).toBeTruthy();
  });
});

describe('posted from the Journal while something else was under way', () => {
  const news = (what: 'posted' | 'maybe-posted') => act(async () => tellPostNews('journal', 'listen-1', what));

  /** A Listen that was offered as private when its discard failed stays, once it is known to be posted. */
  function expectKept() {
    expect(title('Posted')).toBeTruthy();
    expect(screen.getByText(IS_POSTED)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Discard|Sign in|Keep it private/ })).toBeNull();
    expect(mockData.discardListen).not.toHaveBeenCalled();
  }

  test('a discard that then fails leaves it posted, and says that it stays', async () => {
    let refuse: (error: Error) => void = () => {};
    mockData.pollListen.mockResolvedValueOnce({ status: 'timeout' }).mockResolvedValue({ status: 'complete', species: [WREN] });
    mockDiscardPrivate.mockReturnValueOnce(new Promise((_yes, no) => (refuse = no)));
    await open();
    await record();
    await press('Discard');
    await news('posted');
    // Nor can the Listen be read.
    await act(async () => refuse(new ListenError('no-answer', 'slow')));
    await act(() => jest.advanceTimersByTimeAsync(31_000));
    expectKept();
  });

  test('a discard that failed before the news: it stays, and that is said', async () => {
    mockDiscardPrivate.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    await press('Discard');
    expect(button('Discard')).toBeEnabled();
    await news('posted');
    // Told again by each read of the Journal.
    await news('posted');
    await flush();
    expectKept();
    await press('Listen again');
    expect(button('Start listening')).toBeEnabled();
  });

  test('a discard that fails for want of the account: it stays, and there is nothing to sign in for', async () => {
    let refuse: (error: Error) => void = () => {};
    mockDiscardPrivate.mockReturnValueOnce(new Promise((_yes, no) => (refuse = no)));
    await open();
    await record();
    await press('Discard');
    await news('posted');
    mockAuthState = signedInAs(null);
    await act(async () => refuse(new ListenError('signed-out', 'signed out')));
    await flush();
    expectKept();
  });

  test('but after a post from here that got no answer, it can be tried again after signing in', async () => {
    let refuse: (error: Error) => void = () => {};
    mockData.publishListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    mockData.discardListen.mockReturnValueOnce(new Promise((_yes, no) => (refuse = no)));
    await open();
    await record();
    await press('Post to the map');
    await press('Discard');
    await news('posted');
    mockAuthState = signedInAs(null);
    await act(async () => refuse(new ListenError('signed-out', 'signed out')));
    await flush();
    expect(title('Posted')).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent(/signed out/);
    await press('Sign in');
    await signInThroughTheScreen(ME);
    await press('Discard');
    expect(title('Discarded')).toBeTruthy();
    expect(mockData.discardListen).toHaveBeenCalledTimes(2);
  });

  test('a failed discard of a private one, and news of a post that is first unsure: it stays', async () => {
    mockDiscardPrivate.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    await press('Discard');
    await news('maybe-posted');
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(/may be on the map/);
    await news('posted');
    await flush();
    // It was offered as private when they tapped Discard.
    expectKept();
  });

  test('but tapped again once this screen says that it may be on the map, it is deleted', async () => {
    mockDiscardPrivate.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    await press('Discard');
    await news('maybe-posted');
    await press('Discard');
    expect(mockData.discardListen).toHaveBeenCalledTimes(1);
    expect(title('Discarded')).toBeTruthy();
  });

  test.each(['result', 'not sent'])('unsure news while a private one is deleted, which then fails (%s): no later try deletes a posted one', async (from) => {
    let refuse: (error: Error) => void = () => {};
    mockDiscardPrivate.mockReturnValueOnce(new Promise((_yes, no) => (refuse = no)));
    if (from === 'not sent') mockData.sendListen.mockRejectedValue(new Error('lost'));
    await open();
    await record();
    await press('Discard');
    await news('maybe-posted');
    await act(async () => refuse(new ListenError('no-answer', 'slow')));
    await flush();
    // This took the place of the warning.
    expect(screen.getByRole('alert')).toHaveTextContent(NOT_CONFIRMED);
    mockDiscardPrivate.mockRejectedValue(new ListenError('not-found', 'posted'));
    mockMyListen.mockResolvedValue({ id: 'listen-1', published: true });
    await press('Discard');
    expectKept();
  });

  test('nor after unsure news during a post from here that was not sent', async () => {
    let refuse: (error: Error) => void = () => {};
    mockData.publishListen.mockReturnValueOnce(new Promise((_yes, no) => (refuse = no)));
    await open();
    await record();
    await press('Post to the map');
    await news('maybe-posted');
    await act(async () => refuse(new ListenError('signed-out', 'signed out')));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(/signed out/);
    mockDiscardPrivate.mockRejectedValue(new ListenError('not-found', 'posted'));
    mockMyListen.mockResolvedValue({ id: 'listen-1', published: true });
    await press('Discard');
    expectKept();
  });

  test('still waiting for the result, the line that it may be on the map is a warning too', async () => {
    let refuse: (error: Error) => void = () => {};
    mockData.pollListen.mockResolvedValue({ status: 'timeout' });
    mockDiscardPrivate.mockReturnValueOnce(new Promise((_yes, no) => (refuse = no)));
    await open();
    await record();
    await press('Discard');
    await news('maybe-posted');
    await act(async () => refuse(new ListenError('no-answer', 'slow')));
    await flush();
    expect(screen.getByText(/may be on the map/)).toBeTruthy();
    await press('Discard');
    expect(mockData.discardListen).toHaveBeenCalledTimes(1);
  });

  test('news of a post during a discard that did delete it, though its answer was lost: discarded', async () => {
    let refuse: (error: Error) => void = () => {};
    mockDiscardPrivate.mockReturnValueOnce(new Promise((_yes, no) => (refuse = no)));
    mockMyListen.mockResolvedValue(null);
    await open();
    await record();
    await press('Discard');
    await news('posted');
    await act(async () => refuse(new ListenError('no-answer', 'slow')));
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(screen.queryByText(IS_POSTED)).toBeNull();
  });

  test('a post from here that only the Journal saw work still has its note asked for', async () => {
    let lose: (error: Error) => void = () => {};
    mockData.publishListen.mockReturnValue(new Promise((_yes, no) => (lose = no)));
    await open();
    await record();
    mockData.fetchInsight.mockClear();
    await press('Post to the map');
    await news('posted');
    await act(async () => lose(new ListenError('no-answer', 'slow')));
    await flush();
    expect(title('Posted')).toBeTruthy();
    expect(mockData.fetchInsight.mock.calls).toEqual([['listen-1']]);
  });

  test('a take that was let go unsure claims nothing about it, and points to the Journal that knows', async () => {
    mockData.sendListen.mockRejectedValue(new Error('lost'));
    mockDiscardPrivate.mockRejectedValue(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    await press('Discard');
    const left = /Your Journal, in the account you recorded this with, shows whether this Listen is still there and whether it is posted\./;
    expect(screen.getByText(left)).toBeTruthy();
    expect(screen.queryByText(/private/)).toBeNull();
    // Still true once it is posted from there.
    await news('posted');
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(screen.getByText(left)).toBeTruthy();
  });

  test('a take found to be deleted is not called posted by late news', async () => {
    mockData.publishListen.mockRejectedValue(new ListenError('not-found', 'gone'));
    await open();
    await record();
    await press('Post to the map');
    expect(title('Discarded')).toBeTruthy();
    await news('posted');
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(screen.getByText('This Listen is deleted from your account.')).toBeTruthy();
  });

  test('another problem from before the news is not shown as one of a discard', async () => {
    mockData.publishListen.mockRejectedValueOnce(new ListenError('signed-out', 'signed out'));
    await open();
    await record();
    await press('Post to the map');
    await news('posted');
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });

  test('posted is not made unsure by later news, also not for a result still to come', async () => {
    let answer: (result: PollResult) => void = () => {};
    mockData.pollListen.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    await record();
    await news('posted');
    await news('maybe-posted');
    await act(async () => answer({ status: 'complete', species: [WREN] }));
    await flush();
    expect(title('Posted')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Post to the map' })).toBeNull();
  });

  test.each(['posted', 'maybe-posted'] as const)('a send still under way when the news (%s) comes did arrive, though it then fails', async (what) => {
    let refuse: (error: Error) => void = () => {};
    mockData.sendListen.mockReturnValue(new Promise((_yes, no) => (refuse = no)));
    await open();
    await record();
    await news(what);
    // It may still be reading the file.
    expect(mockDeleted).toEqual([]);
    await act(async () => refuse(new Error('lost')));
    await flush();
    expect(mockDeleted).toEqual([FILE]);
    expect(title(what === 'posted' ? 'Posted' : '1 voice at this spot')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Keep it private' })).toBeNull();
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
  });

  test('still waiting for the result, it does not say that it is not on the map', async () => {
    mockData.pollListen.mockResolvedValue({ status: 'timeout' });
    await open();
    await record();
    expect(screen.getByText(/is not on the map/)).toBeTruthy();
    await news('maybe-posted');
    expect(screen.getByText(/may be on the map/)).toBeTruthy();
    expect(screen.queryByText(/is not on the map|Post again/)).toBeNull();
  });

  test.each(['posted', 'maybe-posted'] as const)('a send whose answer was lost did arrive (%s): its audio goes, and it is not sent again', async (what) => {
    mockData.sendListen.mockRejectedValue(new Error('lost'));
    await open();
    await record();
    expect(title('Not sent')).toBeTruthy();
    await news(what);
    await flush();
    expect(mockDeleted).toEqual([FILE]);
    expect(title(what === 'posted' ? 'Posted' : '1 voice at this spot')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Keep it private' })).toBeNull();
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
  });

  test('the Journal is told what came of a post here', async () => {
    const told: unknown[] = [];
    const stop = onPostNews('listen', (...one) => told.push(one));
    mockData.publishListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    await press('Post to the map');
    await press('Post to the map');
    expect(told).toEqual([['listen-1', 'maybe-posted'], ['listen-1', 'posted']]);
    stop();
  });
});

describe('discarded from the Journal', () => {
  const news = (what: 'posted' | 'maybe-posted' | 'deleted') =>
    act(async () => {
      tellPostNews('journal', 'listen-1', what);
    });
  const DELETED = 'This Listen is deleted from your account.';
  const MAYBE_SENT = /^The recording is deleted here, but part of the send may have worked\./;
  /** The real steps of a send, with its upload and its insert replaced. */
  const sendForReal = () => mockData.sendListen.mockImplementation(jest.requireActual('../../src/data/listen').sendListen);
  const told = () => {
    const all: unknown[] = [];
    return { all, stop: onPostNews('listen', (...one) => all.push(one)) };
  };

  test('its result is no longer shown, nor what is told of it later', async () => {
    await open();
    await record();
    await news('deleted');
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(screen.getByText(DELETED)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Post|Keep it private|^Discard/ })).toBeNull();
    await news('posted');
    await news('maybe-posted');
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(mockDiscardPrivate).not.toHaveBeenCalled();
    await press('Listen again');
    expect(button('Start listening')).toBeEnabled();
  });

  test('news of another Listen changes nothing', async () => {
    await open();
    await record();
    await act(async () => tellPostNews('journal', 'another', 'deleted'));
    await flush();
    expect(title('1 voice at this spot')).toBeTruthy();
  });

  test('its result comes later, and is not shown', async () => {
    const result = Promise.withResolvers<PollResult>();
    mockData.pollListen.mockReturnValue(result.promise);
    await open();
    await record();
    await news('deleted');
    await act(async () => result.resolve({ status: 'complete', species: [WREN] }));
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(mockData.fetchInsight).not.toHaveBeenCalled();
  });

  test('it stops waiting for a result that takes long', async () => {
    mockData.pollListen.mockResolvedValue({ status: 'timeout' });
    await open();
    await record();
    expect(title(STILL)).toBeTruthy();
    await news('deleted');
    mockData.pollListen.mockClear();
    await act(() => jest.advanceTimersByTimeAsync(120_000));
    expect(title('Discarded')).toBeTruthy();
    expect(mockData.pollListen).not.toHaveBeenCalled();
  });

  test('after it was said to be posted, the Journal is still believed', async () => {
    await open();
    await record();
    await news('posted');
    await news('deleted');
    await flush();
    expect(title('Discarded')).toBeTruthy();
  });

  test('a post from here that then finds nothing stays discarded', async () => {
    const slow = Promise.withResolvers<void>();
    mockData.publishListen.mockReturnValue(slow.promise);
    await open();
    await record();
    await press('Post to the map');
    await news('deleted');
    await act(async () => slow.reject(new ListenError('not-found', 'gone')));
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button('Listen again')).toBeEnabled();
  });

  test('a take whose send failed, though it had arrived: its file goes, and it is not sent again', async () => {
    mockData.sendListen.mockRejectedValue(new Error('lost'));
    await open();
    await record();
    expect(title('Not sent')).toBeTruthy();
    await news('deleted');
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(screen.getByText(DELETED)).toBeTruthy();
    expect(mockDeleted).toEqual([FILE]);
    expect(mockData.sendListen).toHaveBeenCalledTimes(1);
    expect(mockDiscardPrivate).not.toHaveBeenCalled();
  });

  /** A first send whose answer was lost, and a retry that is held where `hold` says. */
  async function retryHeldAt(hold: 'uploadAudio' | 'createListen') {
    sendForReal();
    mockData.createListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    expect(title('Not sent')).toBeTruthy();
    const held = Promise.withResolvers<unknown>();
    mockData[hold].mockReturnValueOnce(held.promise);
    await press('Try again');
    expect(title('Sending')).toBeTruthy();
    expect(mockData.uploadAudio).toHaveBeenCalledTimes(2);
    expect(mockData.createListen).toHaveBeenCalledTimes(hold === 'createListen' ? 2 : 1);
    return held;
  }

  test('during the upload of a retry: no row is made again, and the file goes once the send has ended', async () => {
    const upload = await retryHeldAt('uploadAudio');
    await news('deleted');
    await flush();
    expect(title('Discarded')).toBeTruthy();
    expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
    // It may still be reading the file.
    expect(mockDeleted).toEqual([]);
    await act(async () => upload.resolve('me/listen-1.m4a'));
    await flush();
    expect(mockData.createListen).toHaveBeenCalledTimes(1);
    expect(mockDiscardPrivate).not.toHaveBeenCalled();
    expect(mockDeleted).toEqual([FILE]);
    expect(title('Discarded')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test.each(['resolved', 'rejected'])('during the insert of a retry, which is then %s: the row it can have made is deleted, once', async (how) => {
    const { all, stop } = told();
    const insert = await retryHeldAt('createListen');
    await news('deleted');
    await flush();
    expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
    // Not before the insert has ended: it could still make the row after that.
    expect(mockDiscardPrivate).not.toHaveBeenCalled();
    expect(mockDeleted).toEqual([]);
    await act(async () => (how === 'resolved' ? insert.resolve(undefined) : insert.reject(new ListenError('no-answer', 'slow'))));
    await flush();
    expect(mockDiscardPrivate.mock.calls).toEqual([['me', 'listen-1']]);
    expect(mockDeleted).toEqual([FILE]);
    expect(title('Discarded')).toBeTruthy();
    expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
    expect(mockData.pollListen).not.toHaveBeenCalled();
    // The Journal can have read the row in between.
    expect(all).toEqual([['listen-1', 'deleted']]);
    stop();
  });

  test.each(['resolved', 'rejected'])('a retry whose insert is %s before the news of the delete comes: the row it can have made is deleted, once', async (how) => {
    const { all, stop } = told();
    // The server has deleted the row, and its answer to the Journal is still on the way.
    const insert = await retryHeldAt('createListen');
    await act(async () => (how === 'resolved' ? insert.resolve(undefined) : insert.reject(new ListenError('no-answer', 'slow'))));
    await flush();
    expect(mockDiscardPrivate).not.toHaveBeenCalled();
    await news('deleted');
    await flush();
    expect(mockDiscardPrivate.mock.calls).toEqual([['me', 'listen-1']]);
    expect(title('Discarded')).toBeTruthy();
    expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
    expect(mockDeleted).toEqual([FILE]);
    expect(all).toEqual([['listen-1', 'deleted']]);
    stop();
  });

  test('during the upload of a third send: the row that the second can have made is deleted, once', async () => {
    const second = await retryHeldAt('createListen');
    await act(async () => second.reject(new ListenError('no-answer', 'slow')));
    await flush();
    const upload = Promise.withResolvers<unknown>();
    mockData.uploadAudio.mockReturnValueOnce(upload.promise);
    await press('Try again');
    await news('deleted');
    await flush();
    expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
    expect(mockDiscardPrivate).not.toHaveBeenCalled();
    await act(async () => upload.resolve('me/listen-1.m4a'));
    await flush();
    expect(mockData.createListen).toHaveBeenCalledTimes(2);
    expect(mockDiscardPrivate.mock.calls).toEqual([['me', 'listen-1']]);
    expect(mockDeleted).toEqual([FILE]);
  });

  test('a row that is posted before the late insert is cleaned up stays, and nothing false is said', async () => {
    const { all, stop } = told();
    const insert = await retryHeldAt('createListen');
    await news('deleted');
    // The delete is of a private one only, so the server finds none.
    mockDiscardPrivate.mockRejectedValue(new ListenError('not-found', 'posted'));
    await act(async () => insert.resolve(undefined));
    await flush();
    expect(mockDiscardPrivate).toHaveBeenCalledTimes(1);
    expect(mockData.discardListen).not.toHaveBeenCalled();
    expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
    expect(all).toEqual([]);
    stop();
  });

  test('the Journal is told of a discard here, and only once it is sure', async () => {
    const { all, stop } = told();
    mockDiscardPrivate.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    await press('Discard');
    expect(all).toEqual([]);
    await press('Discard');
    expect(all).toEqual([['listen-1', 'deleted']]);
    stop();
  });

  test('and of one found to be gone by a post', async () => {
    const { all, stop } = told();
    mockData.publishListen.mockRejectedValue(new ListenError('not-found', 'gone'));
    await open();
    await record();
    await press('Post to the map');
    expect(all).toEqual([['listen-1', 'deleted']]);
    stop();
  });

  test('but not of a take that was never sent, or may have been', async () => {
    const { all, stop } = told();
    mockData.sendListen.mockRejectedValue(new Error('lost'));
    mockDiscardPrivate.mockRejectedValue(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    await press('Discard');
    expect(title('Discarded')).toBeTruthy();
    expect(all).toEqual([]);
    stop();
  });
});

describe('discarding', () => {
  const news = (what: 'posted' | 'maybe-posted' | 'deleted') => act(async () => tellPostNews('journal', 'listen-1', what));
  const told: unknown[] = [];
  let stop = () => {};
  beforeEach(() => {
    told.length = 0;
    stop = onPostNews('listen', (...one) => told.push(one));
  });
  afterEach(() => stop());

  /** The Listen as the server has it. */
  const row = (published: boolean) => ({ id: 'listen-1', status: 'complete', published, session_id: null });
  const failures: [string, () => Error][] = [
    ['not-found', () => new ListenError('not-found', 'none')],
    ['no-answer', () => new ListenError('no-answer', 'slow')],
    ['a network error', () => new TypeError('Network request failed')],
    ['a refusal', () => Object.assign(new Error('refused'), { code: '42501' })],
  ];
  const alert = () => screen.getByRole('alert');
  const isDiscarded = () => screen.queryByRole('header', { name: 'Discarded' }) !== null;
  /** What is shown once it is known to be posted. */
  function expectPosted() {
    expect(title('Posted')).toBeTruthy();
    expect(screen.getByText(IS_POSTED)).toBeTruthy();
    // It was not posted from here.
    expect(screen.queryByText(/Thank you/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Discard|Keep it private|Post to the map/ })).toBeNull();
  }

  describe('one that the screen offers as private', () => {
    test('it asks the server to delete it only if it is private, and this account\'s', async () => {
      await open();
      await record();
      await press('Discard');
      expect(mockDiscardPrivate.mock.calls).toEqual([['me', 'listen-1']]);
      expect(mockData.discardListen).not.toHaveBeenCalled();
      expect(screen.getByText('This Listen is deleted from your account.')).toBeTruthy();
      expect(told).toEqual([['listen-1', 'deleted']]);
    });

    test.each(failures)('%s, and it is posted: it stays, and the tab and the Journal say so', async (_name, error) => {
      mockDiscardPrivate.mockRejectedValue(error());
      mockMyListen.mockResolvedValue(row(true));
      await open();
      await record();
      await press('Discard');
      expect(mockMyListen).toHaveBeenCalledWith('me', 'listen-1');
      expectPosted();
      expect(mockData.discardListen).not.toHaveBeenCalled();
      expect(told).toEqual([['listen-1', 'posted']]);
      // The Journal reads again, and tells it back.
      await news('posted');
      await flush();
      expectPosted();
      // The next take starts clean.
      await press('Listen again');
      await record('file:///cache/take-2.m4a');
      expect(button('Keep it private')).toBeEnabled();
      await press('Post to the map');
      expect(screen.getByText(/Thank you/)).toBeTruthy();
      expect(screen.queryByText(IS_POSTED)).toBeNull();
    });

    test.each(failures)('%s, and it is no longer there: discarded', async (_name, error) => {
      mockDiscardPrivate.mockRejectedValue(error());
      mockMyListen.mockResolvedValue(null);
      await open();
      await record();
      await press('Discard');
      expect(screen.getByText('This Listen is deleted from your account.')).toBeTruthy();
      expect(told).toEqual([['listen-1', 'deleted']]);
    });

    test.each([...failures.map(([name, error]) => [name, error, true] as const), ...failures.map(([name, error]) => [name, error, false] as const)])(
      '%s, and it is still private or cannot be read: not discarded, and a second try has the same filter',
      async (_name, error, canRead) => {
        mockDiscardPrivate.mockRejectedValueOnce(error());
        if (canRead) mockMyListen.mockResolvedValue(row(false));
        await open();
        await record();
        await press('Discard');
        expect(alert()).toHaveTextContent(NOT_CONFIRMED);
        expect(title('1 voice at this spot')).toBeTruthy();
        expect(button('Keep it private')).toBeEnabled();
        expect(told).toEqual([]);
        await press('Discard');
        expect(isDiscarded()).toBe(true);
        expect(mockDiscardPrivate).toHaveBeenCalledTimes(2);
        expect(mockData.discardListen).not.toHaveBeenCalled();
      },
    );

    test.each([
      ['whose result takes long', { status: 'timeout' }, STILL],
      ['that could not be heard', { status: 'failed' }, 'We could not hear this one'],
      ['with no voices', { status: 'complete', species: [] }, 'No voices we could name at this spot'],
    ] as [string, PollResult, string][])('also one %s', async (_name, result, name) => {
      mockData.pollListen.mockResolvedValue(result);
      mockDiscardPrivate.mockRejectedValue(new ListenError('not-found', 'posted'));
      mockMyListen.mockResolvedValue(row(true));
      await open();
      await record();
      expect(title(name)).toBeTruthy();
      await press('Discard');
      expectPosted();
      expect(mockData.discardListen).not.toHaveBeenCalled();
      // Nor does a result that comes later take its place.
      mockData.pollListen.mockResolvedValue({ status: 'complete', species: [WREN] });
      await act(() => jest.advanceTimersByTimeAsync(60_000));
      expectPosted();
    });

    test('news of a post comes while it is deleted: it stays, and is not called unsure', async () => {
      const slow = Promise.withResolvers<void>();
      mockDiscardPrivate.mockReturnValue(slow.promise);
      mockMyListen.mockResolvedValue(row(true));
      await open();
      await record();
      await press('Discard');
      await news('posted');
      await act(async () => slow.reject(new ListenError('not-found', 'posted')));
      await flush();
      expectPosted();
      expect(mockData.discardListen).not.toHaveBeenCalled();
    });

    test('news that it was discarded comes while it is deleted: discarded', async () => {
      const slow = Promise.withResolvers<void>();
      mockDiscardPrivate.mockReturnValue(slow.promise);
      await open();
      await record();
      await press('Discard');
      await news('deleted');
      await act(async () => slow.reject(new ListenError('not-found', 'gone')));
      await flush();
      expect(isDiscarded()).toBe(true);
      expect(screen.queryByRole('alert')).toBeNull();
      await press('Listen again');
      expect(button('Start listening')).toBeEnabled();
    });

    test('news that it was discarded comes while it is read, as posted: discarded, and the Journal is told nothing else', async () => {
      const slow = Promise.withResolvers<unknown>();
      mockDiscardPrivate.mockRejectedValue(new ListenError('no-answer', 'slow'));
      mockMyListen.mockReturnValue(slow.promise);
      await open();
      await record();
      await press('Discard');
      await news('deleted');
      await act(async () => slow.resolve(row(true)));
      await flush();
      expect(isDiscarded()).toBe(true);
      expect(told).toEqual([]);
    });

    test('its note is asked for, as a post from the Journal may still wait for its answer', async () => {
      mockDiscardPrivate.mockRejectedValue(new ListenError('not-found', 'posted'));
      mockMyListen.mockResolvedValue(row(true));
      await open();
      await record();
      mockData.fetchInsight.mockClear();
      await press('Discard');
      expect(mockData.fetchInsight.mock.calls).toEqual([['listen-1']]);
    });
  });

  describe('after a post that could not be confirmed', () => {
    const MAYBE = 'We could not confirm the post, so it may be on the map. Post again to be sure, or discard it.';
    async function postUnconfirmed() {
      mockData.publishListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
      await open();
      await record();
      await press('Post to the map');
      expect(alert()).toHaveTextContent(MAYBE);
      told.length = 0;
    }

    test('it is deleted, posted or not', async () => {
      await postUnconfirmed();
      await press('Discard');
      expect(mockData.discardListen.mock.calls).toEqual([['listen-1']]);
      expect(mockDiscardPrivate).not.toHaveBeenCalled();
      expect(isDiscarded()).toBe(true);
      expect(told).toEqual([['listen-1', 'deleted']]);
    });

    test.each([true, false])('a discard that fails (posted: %s) can be tried again, and still deletes it', async (published) => {
      await postUnconfirmed();
      mockData.discardListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
      mockMyListen.mockResolvedValue(row(published));
      await press('Discard');
      expect(alert()).toHaveTextContent(NOT_CONFIRMED);
      expect(screen.queryByText(IS_POSTED)).toBeNull();
      expect(told).toEqual([]);
      await press('Discard');
      expect(isDiscarded()).toBe(true);
      expect(mockData.discardListen).toHaveBeenCalledTimes(2);
      expect(mockDiscardPrivate).not.toHaveBeenCalled();
    });

    test('also when the news of that post overtakes the discard', async () => {
      await postUnconfirmed();
      const slow = Promise.withResolvers<void>();
      mockData.discardListen.mockReturnValueOnce(slow.promise);
      mockMyListen.mockResolvedValue(row(true));
      await press('Discard');
      await news('posted');
      await act(async () => slow.reject(new ListenError('no-answer', 'slow')));
      await flush();
      expect(title('Posted')).toBeTruthy();
      expect(alert()).toHaveTextContent(NOT_CONFIRMED);
      await press('Discard');
      expect(isDiscarded()).toBe(true);
      expect(mockData.discardListen).toHaveBeenCalledTimes(2);
      expect(mockDiscardPrivate).not.toHaveBeenCalled();
    });

    test('also when that news comes after the discard failed', async () => {
      await postUnconfirmed();
      mockData.discardListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
      await press('Discard');
      await news('posted');
      await flush();
      expect(title('Posted')).toBeTruthy();
      expect(screen.queryByText(IS_POSTED)).toBeNull();
      expect(alert()).toHaveTextContent(NOT_CONFIRMED);
      await press('Discard');
      expect(isDiscarded()).toBe(true);
      expect(mockData.discardListen).toHaveBeenCalledTimes(2);
    });

    test('also after a second post that was not sent', async () => {
      await postUnconfirmed();
      mockData.publishListen.mockRejectedValueOnce(new ListenError('signed-out', 'signed out'));
      await press('Post to the map');
      expect(alert()).toHaveTextContent(/signed out/);
      await press('Discard');
      expect(mockData.discardListen).toHaveBeenCalledTimes(1);
      expect(isDiscarded()).toBe(true);
    });

    test('and one that may have been posted from the Journal, which this screen says too', async () => {
      await open();
      await record();
      await news('maybe-posted');
      await flush();
      expect(alert()).toHaveTextContent(MAYBE);
      await press('Discard');
      expect(mockData.discardListen).toHaveBeenCalledTimes(1);
      expect(isDiscarded()).toBe(true);
    });

    test('nothing by that id: discarded only if the account is still the same', async () => {
      await postUnconfirmed();
      mockData.discardListen.mockRejectedValue(new ListenError('not-found', 'gone'));
      mockMyListen.mockImplementationOnce(async () => {
        mockAuthState = signedInAs(sessionOf('someone-else'));
        return null;
      });
      await press('Discard');
      expect(isDiscarded()).toBe(false);
      mockAuthState = signedInAs(ME);
      mockMyListen.mockResolvedValue(null);
      await press('Discard');
      expect(isDiscarded()).toBe(true);
    });
  });

  describe('a take whose send failed', () => {
    const MAYBE_SENT = /^The recording is deleted here, but part of the send may have worked\./;
    async function failToSend() {
      mockData.sendListen.mockRejectedValue(new ListenError('no-answer', 'slow'));
      await open();
      await record();
      expect(title('Not sent')).toBeTruthy();
    }

    test('it did arrive, and is private: deleted, there and here', async () => {
      await failToSend();
      await press('Discard');
      expect(mockDiscardPrivate.mock.calls).toEqual([['me', 'listen-1']]);
      expect(mockData.discardListen).not.toHaveBeenCalled();
      expect(screen.getByText('This Listen is deleted from your account.')).toBeTruthy();
      expect(mockDeleted).toEqual([FILE]);
      expect(told).toEqual([['listen-1', 'deleted']]);
    });

    test('it did arrive, and was posted: it stays, and its file here goes', async () => {
      await failToSend();
      mockDiscardPrivate.mockRejectedValue(new ListenError('not-found', 'posted'));
      mockMyListen.mockResolvedValue(row(true));
      await press('Discard');
      expectPosted();
      expect(mockDeleted).toEqual([FILE]);
      expect(told).toEqual([['listen-1', 'posted']]);
      await press('Listen again');
      expect(button('Start listening')).toBeEnabled();
    });

    test.each([
      ['it cannot be read', new ReadError('unreachable')],
      ['it is still there', row(false)],
      ['it is not there', null],
    ])('%s: let go, and it says what is not known', async (_name, read) => {
      await failToSend();
      mockDiscardPrivate.mockRejectedValue(new ListenError('no-answer', 'slow'));
      if (read instanceof Error) mockMyListen.mockRejectedValue(read);
      else mockMyListen.mockResolvedValue(read);
      await press('Discard');
      expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
      expect(mockDeleted).toEqual([FILE]);
      expect(told).toEqual([]);
    });

    test.each([
      ['signed out', signedInAs(null)],
      ['with another account', signedInAs(sessionOf('someone-else'))],
      ['when the session cannot be read', { data: { session: null }, error: new Error('offline') }],
    ])('%s: let go too', async (_name, auth) => {
      await failToSend();
      mockAuthState = auth;
      await press('Discard');
      expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
      expect(mockDiscardPrivate).not.toHaveBeenCalled();
      expect(mockData.discardListen).not.toHaveBeenCalled();
      expect(mockDeleted).toEqual([FILE]);
      expect(told).toEqual([]);
    });

    test('when nothing answers, it is not stuck', async () => {
      await failToSend();
      mockDiscardPrivate.mockRejectedValue(new ListenError('no-answer', 'slow'));
      mockGetSession.mockImplementationOnce(async () => mockAuthState).mockImplementation(pending);
      await press('Discard');
      expect(button('Discarding…')).toBeDisabled();
      await act(() => jest.advanceTimersByTimeAsync(15_000));
      await flush();
      expect(screen.getByText(MAYBE_SENT)).toBeTruthy();
      expect(button('Listen again')).toBeEnabled();
    });
  });

  describe('an account that changes is never told "Discarded"', () => {
    const OTHER = signedInAs(sessionOf('someone-else'));

    test.each([
      ['signed out', signedInAs(null), /signed out/],
      ['another account', OTHER, /another account/],
      ['a session that cannot be read', { data: { session: null }, error: new Error('offline') }, /could not check your sign-in/],
    ])('before the delete (%s): nothing is sent, and it says why', async (_name, auth, why) => {
      await open();
      await record();
      mockAuthState = auth;
      await press('Discard');
      expect(alert()).toHaveTextContent(why);
      expect(button('Sign in')).toBeEnabled();
      expect(mockDiscardPrivate).not.toHaveBeenCalled();
      expect(told).toEqual([]);
      mockAuthState = signedInAs(ME);
      await press('Discard');
      expect(isDiscarded()).toBe(true);
    });

    test('during the delete', async () => {
      const slow = Promise.withResolvers<void>();
      mockDiscardPrivate.mockReturnValueOnce(slow.promise);
      mockMyListen.mockResolvedValue(null);
      await open();
      await record();
      await press('Discard');
      mockAuthState = OTHER;
      await act(async () => slow.reject(new ListenError('not-found', 'none')));
      await flush();
      expect(alert()).toHaveTextContent(NOT_CONFIRMED);
      expect(isDiscarded()).toBe(false);
      expect(told).toEqual([]);
    });

    test('while the Listen is read', async () => {
      const slow = Promise.withResolvers<null>();
      mockDiscardPrivate.mockRejectedValueOnce(new ListenError('not-found', 'none'));
      mockMyListen.mockReturnValueOnce(slow.promise);
      await open();
      await record();
      await press('Discard');
      mockAuthState = OTHER;
      await act(async () => slow.resolve(null));
      await flush();
      expect(alert()).toHaveTextContent(NOT_CONFIRMED);
      expect(isDiscarded()).toBe(false);
      expect(told).toEqual([]);
    });
  });
});

describe('posting', () => {
  test('nothing is posted until the tap, and the consent line says what is public', async () => {
    await open();
    await record();
    expect(screen.getByText(CONSENT)).toBeTruthy();
    expect(screen.getByText(/^Also public:.*even ones not listed here.*time.*note.*handle.*recording is not/)).toBeTruthy();
    expect(mockData.publishListen).not.toHaveBeenCalled();
    await press('Post to the map');
    expect(mockData.publishListen.mock.calls).toEqual([['listen-1']]);
    expect(title('Posted')).toBeTruthy();
    await press('Listen again');
    expect(button('Start listening')).toBeEnabled();
  });

  test('the insight is asked for again after the post, which is when the portal keeps it', async () => {
    mockData.publishListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    expect(mockData.fetchInsight).toHaveBeenCalledTimes(1);
    await press('Post to the map');
    expect(mockData.fetchInsight).toHaveBeenCalledTimes(1);
    // The post does not wait for it.
    mockData.fetchInsight.mockImplementation(pending);
    await press('Post to the map');
    expect(title('Posted')).toBeTruthy();
    expect(mockData.fetchInsight.mock.calls).toEqual([['listen-1'], ['listen-1']]);
  });

  test('one tap at a time: posting locks post and discard', async () => {
    mockData.publishListen.mockImplementation(pending);
    await open();
    await record();
    await press('Post to the map');
    expect(button('Posting…')).toBeDisabled();
    expect(button('Discard')).toBeDisabled();
    expect(button('Keep it private')).toBeDisabled();
  });

  test('a post that may have worked is never called private', async () => {
    mockData.publishListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    await open();
    await record();
    await press('Post to the map');
    expect(screen.getByRole('alert')).toHaveTextContent(/may be on the map/);
    expect(screen.queryByRole('button', { name: 'Keep it private' })).toBeNull();
    expect(button('Listen again')).toBeEnabled();
    await press('Listen again');
    // The next take starts clean.
    await record('file:///cache/take-2.m4a');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button('Keep it private')).toBeEnabled();
  });

  test('signed out at the post, it offers sign-in and keeps the result', async () => {
    mockData.publishListen.mockRejectedValueOnce(new ListenError('signed-out', 'signed out'));
    await open();
    await record();
    await press('Post to the map');
    expect(screen.getByRole('alert')).toHaveTextContent(/signed out/);
    mockAuthState = signedInAs(null);
    await press('Sign in');
    await signInThroughTheScreen(ME);
    // Signing in is not consent to post.
    expect(mockData.publishListen).toHaveBeenCalledTimes(1);
    expect(button('Post to the map')).toBeEnabled();
  });

  test('two taps before the screen changes post once', async () => {
    mockData.publishListen.mockImplementation(pending);
    await open();
    await record();
    const post = button('Post to the map');
    await act(async () => {
      // Both before any re-render, so only a guard set at once can stop the second.
      post.props.onClick({ stopPropagation: () => {}, persist: () => {} });
      post.props.onClick({ stopPropagation: () => {}, persist: () => {} });
    });
    expect(mockData.publishListen).toHaveBeenCalledTimes(1);
  });

  test('a session that cannot be read keeps the result and is not called another account', async () => {
    mockData.publishListen.mockRejectedValueOnce(new ListenError('not-found', 'gone'));
    await open();
    await record();
    mockAuthState = { data: { session: null }, error: new Error('offline') };
    await press('Post to the map');
    expect(screen.getByRole('alert')).toHaveTextContent(/could not check your sign-in/);
    await press('Sign in');
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not check your sign-in/);
    mockAuthState = signedInAs(ME);
    await press('Post to the map');
    expect(title('Posted')).toBeTruthy();
  });

  test('a discard that fails keeps the result, and a repeat that finds nothing is done', async () => {
    mockDiscardPrivate
      .mockRejectedValueOnce(new ListenError('no-answer', 'slow'))
      .mockRejectedValueOnce(new ListenError('not-found', 'gone'));
    mockMyListen.mockRejectedValueOnce(new ReadError('unreachable')).mockResolvedValue(null);
    await open();
    await record();
    await press('Discard');
    expect(screen.getByRole('alert')).toHaveTextContent(/could not confirm that it was discarded/);
    expect(title('1 voice at this spot')).toBeTruthy();
    await press('Discard');
    expect(title('Discarded')).toBeTruthy();
  });

  test('posting a Listen that an unanswered discard did delete says it is discarded', async () => {
    mockDiscardPrivate.mockRejectedValue(new ListenError('no-answer', 'slow'));
    mockData.publishListen.mockRejectedValue(new ListenError('not-found', 'gone'));
    await open();
    await record();
    await press('Discard');
    await press('Post to the map');
    expect(title('Discarded')).toBeTruthy();
  });

  test('a discard with another account signed in is not one', async () => {
    await open();
    await record();
    mockAuthState = signedInAs(sessionOf('someone-else'));
    await press('Discard');
    expect(screen.getByRole('alert')).toHaveTextContent(/another account/);
    expect(screen.queryByRole('header', { name: 'Discarded' })).toBeNull();
  });
});

describe('screen readers', () => {
  test('each new state is announced on iOS, but not each second of the recording', async () => {
    Platform.OS = 'ios';
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    await open();
    announce.mockClear();
    await recording(1_000);
    await recording(2_000);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/^Listening/));
    await recorder({ machine: { state: 'stopped', elapsedMs: 20_000 } });
    await recorder({ uri: FILE });
    expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/^1 voice at this spot/));
  });

  test('elsewhere the text is a live region', async () => {
    await open();
    await record();
    let node = title('1 voice at this spot').parent;
    while (node && !node.props.accessibilityLiveRegion) node = node.parent;
    expect(node?.props.accessibilityLiveRegion).toBe('polite');
  });
});

test('unmounted during a send, the file is kept until the send ends', async () => {
  const send = Promise.withResolvers<void>();
  mockData.sendListen.mockReturnValue(send.promise);
  await open();
  await record();
  await screen.unmount();
  expect(mockDeleted).toEqual([]);
  await act(async () => send.resolve());
  expect(mockDeleted).toEqual([FILE]);
  // Nobody is there to see the result.
  expect(mockData.pollListen).not.toHaveBeenCalled();
});

test('unmounted during a send that then fails, the file is deleted', async () => {
  const send = Promise.withResolvers<void>();
  mockData.sendListen.mockReturnValue(send.promise);
  await open();
  await record();
  await screen.unmount();
  await act(async () => send.reject(new TypeError('Network request failed')));
  expect(mockDeleted).toEqual([FILE]);
});

test('leaving the app\'s Listen screen deletes a take nobody can send any more', async () => {
  mockAskLocation.mockResolvedValue({ status: 'denied', granted: false, canAskAgain: true });
  await open();
  await record();
  await screen.unmount();
  expect(mockDeleted).toEqual([FILE]);
});
