// The Today tab with its reads replaced. The real ones run in
// tests/contract/today.contract.test.ts, and the web build in tests/smoke/today.smoke.spec.ts.
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, AppState } from 'react-native';

import RootLayout from '../../app/_layout';
import TabsLayout from '../../app/(tabs)/_layout';
import TodayTab from '../../app/(tabs)/today';
import { ReadError } from '../../src/data/read';
import type { Feed, FeedItem } from '../../src/data/today';

const WASH = '20000000-0000-4000-8000-000000000001';
const ANA = 'ana';
const BEN = 'ben';

const mockFeed = jest.fn();
jest.mock('../../src/data/today', () => ({ todayFeed: (...args: unknown[]) => mockFeed(...args) }));

type Session = { user: { id: string } } | null;
/** The account of this device, as supabase-js holds it. */
const mockAuth = {
  session: null as Session,
  /** Whether the stored session has been told to the app yet. */
  loaded: true,
  listeners: new Set<(event: string, session: Session) => void>(),
  getSession: jest.fn(),
};
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockAuth.getSession(),
      onAuthStateChange: (tell: (event: string, session: Session) => void) => {
        mockAuth.listeners.add(tell);
        if (mockAuth.loaded) tell('INITIAL_SESSION', mockAuth.session);
        return { data: { subscription: { unsubscribe: () => mockAuth.listeners.delete(tell) } } };
      },
    },
  },
}));

const signedInAs = (id: string | null) => {
  mockAuth.session = id ? { user: { id } } : null;
  return act(async () => mockAuth.listeners.forEach((tell) => tell(id ? 'SIGNED_IN' : 'SIGNED_OUT', mockAuth.session)));
};

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const heard = (species: string, minutes = 5, over = {}): FeedItem => ({
  kind: 'heard',
  key: `heard ${species} ${minutes}`,
  at: minutesAgo(minutes),
  species,
  placeId: WASH,
  placeName: 'Cottonwood Wash',
  count: 1,
  atLeast: false,
  ...over,
});
const listen = (voices: string[], minutes = 120, over = {}): FeedItem => ({
  kind: 'listen',
  key: `listen ${voices} ${minutes}`,
  at: minutesAgo(minutes),
  spots: 1,
  voices,
  handle: 'fieldtest',
  ...over,
});
const feed = (items: FeedItem[], over: Partial<Feed> = {}): Feed => ({
  of: items[0]?.kind === 'heard' ? 'followed' : 'everyone',
  items,
  end: true,
  mayMiss: false,
  missing: null,
  ...over,
});

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/today': TodayTab,
  '(tabs)/map': () => null,
  '(tabs)/listen': () => null,
  '(tabs)/places': () => null,
  '(tabs)/journal': () => null,
  'place/[id]': () => null,
  'sign-in': () => null,
};

const settle = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));
async function open() {
  const app = await renderRouter(routes, { initialUrl: '/today' });
  await settle();
  return app;
}
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const leaveAndComeBack = async () => {
  await act(async () => router.navigate('/map'));
  await act(async () => router.navigate('/today'));
  await settle();
};

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const QUIET = 'Quiet so far. Follow a place, or go listen to yours.';
const FOLLOWED = 'Places you follow, last 7 days';
const PUBLIC = 'Newest Listens, from anyone';
const HINT = 'These are from everyone, not from places you follow. To see a place here, open it from the map and follow it.';
const UNREAD = 'Your sign-in could not be checked. Check your connection, then try again.';

const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level));
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
const appState = jest.spyOn(AppState, 'addEventListener');

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 30, 12));
  mockAuth.session = null;
  mockAuth.loaded = true;
  mockAuth.listeners.clear();
  mockAuth.getSession.mockReset().mockImplementation(async () => ({ data: { session: mockAuth.session }, error: null }));
  mockFeed.mockReset().mockImplementation(async (id) => (id ? feed([heard(`${id}'s wren`)]) : feed([listen(['Verdin'])])));
  logs.forEach((spy) => spy.mockClear());
  announce.mockClear();
  appState.mockClear();
});
afterEach(() => {
  logs.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  jest.useRealTimers();
});

describe('what it shows', () => {
  test('signed out: the newest Listens, which open nothing, and an end', async () => {
    mockFeed.mockResolvedValue(feed([listen(['Verdin', 'Cactus Wren'], 120, { spots: 3 }), listen(['Elf Owl'], 60 * 24 * 40, { handle: null })]));
    await open();
    expect(mockFeed).toHaveBeenCalledWith(null, expect.anything());
    expect(screen.getByRole('header', { name: 'Today' })).toBeTruthy();
    expect(screen.getByRole('header', { name: PUBLIC })).toBeTruthy();
    expect(screen.getByText('Verdin and 1 other')).toBeTruthy();
    expect(screen.getByText('Listen · 3 spots · 2h ago · @fieldtest')).toBeTruthy();
    expect(screen.getByText('Listen · 40d ago')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('That is the end. There are no older Listens to show.')).toBeTruthy();
    // It asks for nothing.
    expect(screen.queryByRole('button', { name: /sign in|location/i })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('signed in: the voices at followed places, each opening its place', async () => {
    mockAuth.session = { user: { id: ANA } };
    mockFeed.mockResolvedValue(feed([heard('Cactus Wren', 5, { count: 4 }), heard('Elf Owl', 30), heard('Verdin', 90, { count: 5_000, atLeast: true })]));
    const app = await open();
    expect(mockFeed).toHaveBeenCalledWith(ANA, expect.anything());
    expect(screen.getByRole('header', { name: FOLLOWED })).toBeTruthy();
    expect(screen.getByText('Cottonwood Wash · 4 times, last 5 min ago')).toBeTruthy();
    expect(screen.getByText('Cottonwood Wash · once, 30 min ago')).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
    expect(screen.getByText('That is the end of the last 7 days.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Verdin at Cottonwood Wash, at least 5000 times, last 2h ago' }));
    expect(app.getPathname()).toBe(`/place/${WASH}`);
  });

  test("signed in, following nothing: everyone's Listens, called that, with how to follow a place", async () => {
    mockAuth.session = { user: { id: ANA } };
    mockFeed.mockResolvedValue(feed([listen(['Verdin'])], { mayMiss: true }));
    const app = await open();
    expect(screen.getByRole('header', { name: PUBLIC })).toBeTruthy();
    expect(screen.getByText(HINT)).toBeTruthy();
    expect(announce).toHaveBeenLastCalledWith(expect.stringContaining(HINT));
    expect(screen.queryByRole('header', { name: FOLLOWED })).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/there may be more/)).toBeTruthy();
    await press('Open the map');
    expect(app.getPathname()).toBe('/map');
    // After a first follow: what is still shown until that is read must not say that they follow nothing.
    mockFeed.mockRejectedValueOnce(new ReadError('unreachable'));
    await act(async () => router.navigate('/today'));
    await settle();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/do not follow/)).toBeNull();
    await act(async () => router.navigate('/map'));
    mockFeed.mockResolvedValue(feed([heard('Elf Owl')]));
    await act(async () => router.navigate('/today'));
    await settle();
    expect(screen.getByRole('header', { name: FOLLOWED })).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
    expect(screen.queryByText('Verdin')).toBeNull();
  });

  test('signed out, nothing is said about following', async () => {
    await open();
    expect(screen.queryByText(HINT)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open the map' })).toBeNull();
  });

  test.each([
    [null, 'everyone'],
    [ANA, 'everyone'],
    [ANA, 'followed'],
  ] as const)('empty, for %s of %s: it says so, with ways on, and no end marker', async (id, of) => {
    mockAuth.session = id ? { user: { id } } : null;
    mockFeed.mockResolvedValue(feed([], { of }));
    const app = await open();
    expect(screen.getByText(QUIET)).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
    expect(screen.queryByText(/That is the end/)).toBeNull();
    await press('Go listen');
    expect(app.getPathname()).toBe('/listen');
    await act(async () => router.navigate('/today'));
    await settle();
    await press('Open the map');
    expect(app.getPathname()).toBe('/map');
  });

  test('a list that was cut off does not claim to be everything', async () => {
    mockFeed.mockResolvedValue(feed([listen(['Verdin'])], { mayMiss: true }));
    await open();
    expect(screen.getByText('That is the end for now. These are only the newest: there may be more.')).toBeTruthy();
    expect(screen.queryByText(/no older/)).toBeNull();
  });

  test('nothing to show among the newest is not called quiet', async () => {
    mockFeed.mockResolvedValue(feed([], { mayMiss: true }));
    await open();
    expect(screen.getByText('None of the newest has a voice to show. There may be older ones that do.')).toBeTruthy();
    expect(screen.queryByText(QUIET)).toBeNull();
  });

  test.each([
    ['refused', 'Some Listens may be missing. Magora had a problem. Try again in a while.'],
    ['unreachable', 'Some Listens may be missing. Check your connection, then try again.'],
  ] as const)('one source is missing (%s): it says so and shows the rest', async (missing, message) => {
    mockFeed.mockResolvedValueOnce(feed([listen(['Verdin'])], { missing }));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByText('Verdin')).toBeTruthy();
    expect(screen.getByText('That is the end for now. Some Listens may be missing.')).toBeTruthy();
    await press('Try again');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('That is the end. There are no older Listens to show.')).toBeTruthy();
  });

  test('one source is missing and the other is empty: not quiet', async () => {
    mockFeed.mockResolvedValue(feed([], { missing: 'refused' }));
    await open();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText(QUIET)).toBeNull();
  });
});

describe('loading and failing', () => {
  test('until there is an answer it is looking, not quiet', async () => {
    const slow = deferred<Feed>();
    mockFeed.mockReturnValue(slow.promise);
    await open();
    expect(screen.getByText('Looking…')).toBeTruthy();
    expect(screen.queryByText(QUIET)).toBeNull();
    await act(async () => slow.resolve(feed([])));
    expect(screen.getByText(QUIET)).toBeTruthy();
    expect(screen.queryByText('Looking…')).toBeNull();
    expect(announce).toHaveBeenLastCalledWith(expect.stringContaining(QUIET));
  });

  test.each([
    ['unreachable', 'Today could not be loaded. Check your connection, then try again.'],
    ['refused', 'Today could not be loaded. Magora had a problem. Try again in a while.'],
  ] as const)('%s: it says so, and a retry works', async (problem, message) => {
    mockFeed.mockRejectedValueOnce(new ReadError(problem));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(announce).toHaveBeenCalledWith(message);
    expect(screen.queryByText(QUIET)).toBeNull();
    expect(screen.queryByText('Looking…')).toBeNull();
    await press('Try again');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Verdin')).toBeTruthy();
  });

  test('a failed refresh keeps the list, says that it may be old, and claims no end', async () => {
    await open();
    mockFeed.mockRejectedValue(new ReadError('unreachable'));
    await leaveAndComeBack();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded.* What is shown may be old\.$/);
    expect(screen.getByText('Verdin')).toBeTruthy();
    expect(screen.getByText('That is the end of what was loaded before.')).toBeTruthy();
  });

  test('a failed refresh of an empty feed is not quiet', async () => {
    mockFeed.mockResolvedValueOnce(feed([])).mockRejectedValue(new ReadError('unreachable'));
    await open();
    await leaveAndComeBack();
    expect(screen.queryByText(QUIET)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Today could not be loaded. Check your connection, then try again.');
  });
});

describe('trying again', () => {
  test('over an old list it says that it is looking, and claims nothing yet', async () => {
    await open();
    mockFeed.mockRejectedValueOnce(new ReadError('unreachable'));
    await leaveAndComeBack();
    const slow = deferred<Feed>();
    mockFeed.mockReturnValueOnce(slow.promise);
    await press('Try again');
    expect(screen.getByText('Looking…')).toBeTruthy();
    expect(screen.getByText('Verdin')).toBeTruthy();
    expect(screen.getByText('That is the end of what was loaded before.')).toBeTruthy();
    await act(async () => slow.resolve(feed([listen(['Elf Owl'])])));
    expect(screen.queryByText('Looking…')).toBeNull();
    expect(screen.getByText(/There are no older Listens/)).toBeTruthy();
  });

  test('over a part of the Listens too', async () => {
    mockFeed.mockResolvedValueOnce(feed([listen(['Verdin'])], { missing: 'refused' })).mockReturnValueOnce(new Promise(() => {}));
    await open();
    await press('Try again');
    expect(screen.getByText('Looking…')).toBeTruthy();
    expect(screen.getByText('That is the end for now. Some Listens may be missing.')).toBeTruthy();
  });

  test('a failure does not come back over a later answer', async () => {
    mockFeed.mockRejectedValueOnce(new ReadError('refused'));
    await open();
    await signedInAs(ANA);
    await settle();
    await signedInAs(null);
    await settle();
    expect(screen.getByText('Verdin')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('who is looking', () => {
  test('a signed-in person never sees the public feed while their session loads', async () => {
    mockAuth.session = { user: { id: ANA } };
    mockAuth.loaded = false;
    const stored = deferred<unknown>();
    mockAuth.getSession.mockReturnValue(stored.promise);
    await open();
    expect(screen.getByText('Looking…')).toBeTruthy();
    expect(mockFeed).not.toHaveBeenCalled();
    await act(async () => stored.resolve({ data: { session: mockAuth.session }, error: null }));
    // supabase-js tells the app of a session it has loaded, too.
    await signedInAs(ANA);
    await settle();
    expect(screen.getByText("ana's wren")).toBeTruthy();
    expect(mockFeed.mock.calls.every(([id]) => id === ANA)).toBe(true);
  });

  test('a session that cannot be read is not shown as signed out', async () => {
    mockAuth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('offline') });
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(UNREAD);
    expect(mockFeed).not.toHaveBeenCalled();
    await press('Try again');
    expect(screen.getByText('Verdin')).toBeTruthy();
  });

  test('a session that can no longer be read keeps the list, which may be old', async () => {
    mockAuth.session = { user: { id: ANA } };
    await open();
    mockAuth.getSession.mockResolvedValue({ data: { session: null }, error: new Error('offline') });
    await leaveAndComeBack();
    expect(screen.getByRole('alert')).toHaveTextContent(`${UNREAD} What is shown may be old.`);
    expect(screen.getByText("ana's wren")).toBeTruthy();
    expect(mockFeed).toHaveBeenCalledTimes(1);
  });

  test('another account never sees the last one\'s feed', async () => {
    mockAuth.session = { user: { id: ANA } };
    await open();
    const next = deferred<Feed>();
    mockFeed.mockReturnValue(next.promise);
    await signedInAs(BEN);
    expect(screen.queryByText("ana's wren")).toBeNull();
    expect(screen.queryByRole('header', { name: FOLLOWED })).toBeNull();
    await act(async () => next.resolve(feed([heard('Elf Owl')])));
    expect(screen.getByText('Elf Owl')).toBeTruthy();
  });

  test('nor while the next session is still being read', async () => {
    mockAuth.session = { user: { id: ANA } };
    await open();
    mockAuth.getSession.mockReturnValue(new Promise(() => {}));
    await signedInAs(BEN);
    expect(screen.queryByText("ana's wren")).toBeNull();
    expect(screen.getByText('Looking…')).toBeTruthy();
  });

  test('nor does no one, after signing out, while that is still being checked', async () => {
    mockAuth.session = { user: { id: ANA } };
    await open();
    mockAuth.getSession.mockReturnValue(new Promise(() => {}));
    await signedInAs(null);
    expect(screen.queryByText("ana's wren")).toBeNull();
    expect(screen.getByText('Looking…')).toBeTruthy();
  });

  test('nor when it arrives late', async () => {
    mockAuth.session = { user: { id: ANA } };
    const late = deferred<Feed>();
    mockFeed.mockReturnValueOnce(late.promise);
    await open();
    await signedInAs(BEN);
    await settle();
    expect(mockFeed.mock.calls[0][1].aborted).toBe(true);
    await act(async () => late.resolve(feed([heard("ana's wren")])));
    expect(screen.queryByText("ana's wren")).toBeNull();
    expect(screen.getByText("ben's wren")).toBeTruthy();
  });

  test("nor its problem", async () => {
    mockAuth.session = { user: { id: ANA } };
    mockFeed.mockRejectedValueOnce(new ReadError('refused')).mockReturnValue(new Promise(() => {}));
    await open();
    expect(screen.getByRole('alert')).toBeTruthy();
    await signedInAs(BEN);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Looking…')).toBeTruthy();
  });

  test('after signing out it is the public feed, and after signing in no longer', async () => {
    mockAuth.session = { user: { id: ANA } };
    await open();
    const slow = deferred<Feed>();
    mockFeed.mockReturnValueOnce(slow.promise);
    await signedInAs(null);
    await settle();
    // Before the public feed has even arrived.
    expect(screen.queryByText("ana's wren")).toBeNull();
    await act(async () => slow.resolve(feed([listen(['Verdin'])])));
    expect(screen.getByRole('header', { name: PUBLIC })).toBeTruthy();
    mockFeed.mockReturnValueOnce(new Promise(() => {}));
    await signedInAs(BEN);
    await settle();
    expect(screen.queryByText('Verdin')).toBeNull();
    expect(screen.getByText('Looking…')).toBeTruthy();
  });

  test('an account that comes back before the other was even read is read anew, not called quiet', async () => {
    mockAuth.session = { user: { id: ANA } };
    mockFeed.mockResolvedValueOnce(feed([], { of: 'followed' })).mockReturnValue(new Promise(() => {}));
    await open();
    expect(screen.getByText(QUIET)).toBeTruthy();
    mockAuth.getSession.mockReturnValue(new Promise(() => {}));
    await signedInAs(BEN);
    await signedInAs(ANA);
    await settle();
    expect(screen.queryByText(QUIET)).toBeNull();
    expect(screen.getByText('Looking…')).toBeTruthy();
  });

  test('a refreshed token of the same account reads nothing again', async () => {
    mockAuth.session = { user: { id: ANA } };
    await open();
    await signedInAs(ANA);
    await settle();
    expect(mockFeed).toHaveBeenCalledTimes(1);
  });
});

describe('keeping up', () => {
  test('it is read again when the tab or the app comes to the front, and keeps the list meanwhile', async () => {
    await open();
    expect(mockFeed).toHaveBeenCalledTimes(1);
    mockFeed.mockResolvedValue(feed([listen(['Elf Owl'])]));
    await leaveAndComeBack();
    expect(mockFeed).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Elf Owl')).toBeTruthy();
    const slow = deferred<Feed>();
    mockFeed.mockReturnValue(slow.promise);
    await act(async () => appState.mock.calls.forEach(([, tell]) => tell('active')));
    await settle();
    expect(mockFeed).toHaveBeenCalledTimes(3);
    expect(screen.getByText('Elf Owl')).toBeTruthy();
    await act(async () => slow.resolve(feed([listen(['Verdin'])])));
    expect(screen.queryByText('Elf Owl')).toBeNull();
  });

  test('reading a good list again says nothing, and an empty one is not called quiet meanwhile', async () => {
    await open();
    mockFeed.mockReturnValueOnce(new Promise(() => {}));
    await leaveAndComeBack();
    expect(screen.queryByText('Looking…')).toBeNull();
    mockFeed.mockResolvedValueOnce(feed([])).mockReturnValueOnce(new Promise(() => {}));
    await leaveAndComeBack();
    expect(screen.getByRole('button', { name: 'Go listen' })).toBeTruthy();
    await leaveAndComeBack();
    expect(screen.getByText('Looking…')).toBeTruthy();
    expect(screen.queryByText(QUIET)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Go listen' })).toBeNull();
  });

  test('times do not go stale while it stays open, and nothing is read or said for it', async () => {
    await open();
    expect(screen.getByText('Listen · 2h ago · @fieldtest')).toBeTruthy();
    announce.mockClear();
    await settle(61 * 60_000);
    expect(screen.getByText('Listen · 3h ago · @fieldtest')).toBeTruthy();
    expect(mockFeed).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
  });
});
