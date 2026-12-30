// The Place screen, and the ways to it from the map and from sign-in, with the reads and
// writes replaced. The real ones run in tests/contract/place.contract.test.ts, and the web
// build in tests/smoke/place.smoke.spec.ts.
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { AccessibilityInfo, AppState } from 'react-native';

import RootLayout from '../../app/_layout';
import TabsLayout from '../../app/(tabs)/_layout';
import MapTab from '../../app/(tabs)/map';
import Place from '../../app/place/[id]';
import SignIn from '../../app/sign-in';
import { NoPlaceError, type PlaceNotice, startOfDay } from '../../src/data/place';
import { ReadError } from '../../src/data/read';

const WASH = '20000000-0000-4000-8000-000000000001';
const MESA = '20000000-0000-4000-8000-000000000002';
const ANA = 'ana';
const BEN = 'ben';

const mockData = {
  placeNotice: jest.fn(),
  isFollowing: jest.fn(),
  followPlace: jest.fn(),
  unfollowPlace: jest.fn(),
  myListener: jest.fn(),
  claimHandle: jest.fn(),
};
jest.mock('../../src/data/place', () => {
  const pass = (name: string) => (...args: unknown[]) => (mockData as Record<string, jest.Mock>)[name](...args);
  return {
    ...jest.requireActual('../../src/data/place'),
    placeNotice: pass('placeNotice'),
    isFollowing: pass('isFollowing'),
    followPlace: pass('followPlace'),
    unfollowPlace: pass('unfollowPlace'),
  };
});
jest.mock('../../src/data/listener', () => ({
  ...jest.requireActual('../../src/data/listener'),
  myListener: (...args: unknown[]) => mockData.myListener(...args),
  claimHandle: (...args: unknown[]) => mockData.claimHandle(...args),
}));
const PLACE_ROW = { id: WASH, name: 'Cottonwood Wash', lat: 29.2, lon: -103.2, habitat_type: 'Riparian', elevation_m: 2200, elevation_unit: 'ft', is_active: true };
const mockNodes = jest.fn();
jest.mock('../../src/data/map', () => ({
  ...jest.requireActual('../../src/data/map'),
  listedNodes: () => mockNodes(),
  recentPublicListens: async () => [],
  recentPublicSessions: async () => [],
}));

type Session = { user: { id: string } } | null;
/** The account of this device, as supabase-js holds it. */
const mockAuth = {
  session: null as Session,
  listeners: new Set<(event: string, session: Session) => void>(),
  getSession: jest.fn(),
};
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockAuth.getSession(),
      signInWithOtp: async () => ({ error: null }),
      verifyOtp: async () => {
        mockAuth.session = { user: { id: 'ana' } };
        mockAuth.listeners.forEach((tell) => tell('SIGNED_IN', mockAuth.session));
        return { data: { session: mockAuth.session }, error: null };
      },
      onAuthStateChange: (tell: (event: string, session: Session) => void) => {
        mockAuth.listeners.add(tell);
        tell('INITIAL_SESSION', mockAuth.session);
        return { data: { subscription: { unsubscribe: () => mockAuth.listeners.delete(tell) } } };
      },
    },
  },
}));

const signedInAs = (id: string | null) => {
  mockAuth.session = id ? { user: { id } } : null;
  return act(async () => mockAuth.listeners.forEach((tell) => tell(id ? 'SIGNED_IN' : 'SIGNED_OUT', mockAuth.session)));
};

const notice = (over: Partial<PlaceNotice> = {}): PlaceNotice => ({
  node: { id: WASH, name: 'Cottonwood Wash', habitat_type: 'Riparian', elevation_m: 2200, elevation_unit: 'ft', is_active: true },
  heardToday: [
    { species: 'Cactus Wren', count: 4 },
    { species: 'Verdin', count: 1 },
  ],
  recentDetections: [
    { id: 'a', species: 'Cactus Wren', detected_at: new Date(Date.now() - 5 * 60_000).toISOString() },
    { id: 'b', species: 'Cactus Wren', detected_at: new Date(Date.now() - 9 * 60_000).toISOString() },
    { id: 'c', species: 'Canyon Towhee', detected_at: new Date(Date.now() - 3 * 86_400_000).toISOString() },
  ],
  day: startOfDay(new Date()).getTime(),
  ...over,
});

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/today': () => null,
  '(tabs)/map': MapTab,
  '(tabs)/listen': () => null,
  '(tabs)/places': () => null,
  '(tabs)/journal': () => null,
  'place/[id]': Place,
  'sign-in': SignIn,
};

const settle = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));
async function open(initialUrl = `/place/${WASH}`) {
  const app = await renderRouter(routes, { initialUrl });
  await settle();
  return app;
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
  await settle();
};
const FOLLOW = 'Follow this place';
const UNFOLLOW = 'Stop following';
const FOLLOWING = 'You follow this place.';
const SHEET = 'Pick a handle to follow places';
const CLAIM = 'Claim handle and follow';
const inSheet = () => within(screen.getByTestId('claim sheet'));

function deferred<T = void>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level));
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 30, 12));
  mockAuth.session = null;
  mockAuth.listeners.clear();
  mockAuth.getSession.mockReset().mockImplementation(async () => ({ data: { session: mockAuth.session }, error: null }));
  mockNodes.mockReset().mockResolvedValue([PLACE_ROW]);
  mockData.placeNotice.mockReset().mockImplementation(async () => notice());
  // A server that remembers.
  const follows = new Set<string>();
  const handles = new Map<string, string>();
  mockData.isFollowing.mockReset().mockImplementation(async (node, user) => follows.has(`${node} ${user}`));
  mockData.followPlace.mockReset().mockImplementation(async (node, user) => void follows.add(`${node} ${user}`));
  mockData.unfollowPlace.mockReset().mockImplementation(async (node, user) => void follows.delete(`${node} ${user}`));
  mockData.myListener.mockReset().mockImplementation(async (id) => (handles.has(id) ? { id, handle: handles.get(id) } : null));
  mockData.claimHandle.mockReset().mockImplementation(async (id, handle) => {
    handles.set(id, handle);
    return { id, handle };
  });
  logs.forEach((spy) => spy.mockClear());
  announce.mockClear();
});
afterEach(() => {
  logs.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  jest.useRealTimers();
});

const hasHandle = (id = ANA) => mockData.myListener.mockImplementation(async (asked) => (asked === id ? { id, handle: 'wren' } : null));

describe('the page', () => {
  test('signed out, from a link, it says what the place is and who was heard', async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Cottonwood Wash' })).toBeTruthy();
    expect(screen.getByText('Place · Riparian · 2200 ft')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Heard today' })).toBeTruthy();
    expect(screen.getByText('4 times')).toBeTruthy();
    expect(screen.getByText('Once')).toBeTruthy();
    // Each voice once, when it was last heard, also from another day.
    expect(screen.getByText('5 min ago')).toBeTruthy();
    expect(screen.queryByText('9 min ago')).toBeNull();
    expect(screen.getByText('3d ago')).toBeTruthy();
    expect(mockData.isFollowing).not.toHaveBeenCalled();
    expect(button(FOLLOW)).toBeEnabled();
  });

  test('a place no one was heard at today says so, and keeps who was heard before', async () => {
    mockData.placeNotice.mockResolvedValue(notice({ heardToday: [] }));
    await open();
    expect(screen.getByText('No voices named here yet today.')).toBeTruthy();
    expect(screen.getByText('Canyon Towhee')).toBeTruthy();
  });

  test('with no voices at all it does not claim that there never were any', async () => {
    mockData.placeNotice.mockResolvedValue(notice({ heardToday: [], recentDetections: [] }));
    await open();
    expect(screen.getByText('No recent voices to show.')).toBeTruthy();
  });

  test('a post that stopped says so, as on the map', async () => {
    const { node } = notice();
    mockData.placeNotice.mockResolvedValue(notice({ node: { ...node, is_active: false } }));
    await open();
    expect(screen.getByText(/offline, no longer listening/)).toBeTruthy();
  });

  test.each(['nope', '20000000-0000-4000-8000-00000000000', 'a%20b', 'null'])('the link /place/%s is not to a place, and asks the server nothing', async (id) => {
    await open(`/place/${id}`);
    expect(screen.getByRole('alert')).toHaveTextContent('This link does not lead to a place. Look for the place on the map.');
    expect(mockData.placeNotice).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByRole('button', { name: FOLLOW })).toBeNull();
    await press('Open the map');
    expect(screen.getByRole('header', { name: 'Map' })).toBeTruthy();
  });

  test('a place that is not there says so, with no retry', async () => {
    mockData.placeNotice.mockRejectedValue(new NoPlaceError());
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('Magora has no place at this link. It may have been removed.');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByRole('button', { name: FOLLOW })).toBeNull();
  });

  test('a place found to be gone does not come back while it is looked for again', async () => {
    await open();
    mockData.placeNotice.mockRejectedValueOnce(new NoPlaceError()).mockReturnValue(new Promise(() => {}));
    for (let i = 0; i < 2; i++) {
      await act(async () => router.push('/today'));
      await act(async () => router.back());
      await settle();
    }
    expect(mockData.placeNotice).toHaveBeenCalledTimes(3);
    expect(screen.queryByText('Cottonwood Wash')).toBeNull();
    expect(screen.queryByRole('button', { name: FOLLOW })).toBeNull();
  });

  test.each([
    ['unreachable', 'This place could not be loaded. Check your connection, then try again.'],
    ['refused', 'This place could not be loaded. Magora had a problem. Try again in a while.'],
  ] as const)('%s: it says so, and a retry works', async (problem, message) => {
    mockData.placeNotice.mockRejectedValueOnce(new ReadError(problem));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByText(/No voices/)).toBeNull();
    expect(announce).toHaveBeenCalledWith(message);
    await press('Try again');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('header', { name: 'Cottonwood Wash' })).toBeTruthy();
  });

  test('a failed refresh keeps what was there, and says that it may be old', async () => {
    await open();
    mockData.placeNotice.mockRejectedValue(new ReadError('unreachable'));
    await act(async () => router.push('/today'));
    await act(async () => router.back());
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded.* What is shown may be old\.$/);
    expect(screen.getByText('4 times')).toBeTruthy();
  });
});

describe('the day changes while the page is open', () => {
  beforeEach(() => jest.setSystemTime(new Date(2026, 11, 30, 23, 50)));

  test('at midnight today is counted anew, and yesterday is never called today', async () => {
    await open();
    const next = deferred<PlaceNotice>();
    mockData.placeNotice.mockReturnValue(next.promise);
    await settle(11 * 60_000);
    expect(mockData.placeNotice).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('4 times')).toBeNull();
    expect(screen.getByText('Counting…')).toBeTruthy();
    await act(async () => next.resolve(notice({ heardToday: [{ species: 'Elf Owl', count: 2 }] })));
    expect(screen.getByText('2 times')).toBeTruthy();
  });

  test('a count that began before midnight and ended after is not today\'s', async () => {
    const slow = deferred<PlaceNotice>();
    mockData.placeNotice.mockReturnValueOnce(slow.promise);
    const before = notice();
    await open();
    await settle(11 * 60_000);
    await act(async () => slow.resolve(before));
    expect(mockData.placeNotice).toHaveBeenCalledTimes(2);
    expect(mockData.placeNotice.mock.calls[0][1].aborted).toBe(true);
  });

  test('a read that starts just before midnight and counts the new day is shown at once', async () => {
    jest.setSystemTime(new Date(2026, 11, 30, 23, 59, 59, 900));
    mockData.placeNotice.mockImplementationOnce(async () => {
      jest.setSystemTime(new Date(2026, 11, 31, 0, 0, 0, 100));
      return notice();
    });
    await open();
    expect(mockData.placeNotice).toHaveBeenCalledTimes(1);
    expect(screen.getByText('4 times')).toBeTruthy();
  });

  test('when the new day cannot be read, today is not loaded rather than empty', async () => {
    await open();
    mockData.placeNotice.mockRejectedValue(new ReadError('unreachable'));
    await settle(11 * 60_000);
    expect(screen.getByText('Not loaded.')).toBeTruthy();
    expect(screen.queryByText('4 times')).toBeNull();
  });

  test('a phone that slept through midnight counts again when the app comes back', async () => {
    const listen = AppState.addEventListener as jest.Mock;
    listen.mockClear();
    await open();
    jest.setSystemTime(new Date(2026, 11, 31, 8));
    const calls = mockData.placeNotice.mock.calls.length;
    await act(async () => listen.mock.calls.forEach(([, tell]) => tell('active')));
    await settle();
    expect(mockData.placeNotice.mock.calls.length).toBeGreaterThan(calls);
  });
});

describe('from the map and back', () => {
  test('a row on the map shows it there, and its Open button opens the page', async () => {
    const app = await open('/map');
    await fireEvent.press(button(/^Cottonwood Wash/));
    expect(app.getPathname()).toBe('/map');
    expect(button(/^Cottonwood Wash/)).toBeSelected();
    await fireEvent.press(screen.getByRole('link', { name: 'Open Cottonwood Wash' }));
    await settle();
    expect(app.getPathname()).toBe(`/place/${WASH}`);
    expect(mockData.placeNotice.mock.calls[0][0]).toBe(WASH);
    await press('Back');
    expect(app.getPathname()).toBe('/map');
    // As it was.
    expect(button(/^Cottonwood Wash/)).toBeSelected();
  });

  test('a tapped pin leads to the page too', async () => {
    const app = await open('/map');
    await act(() => screen.getByTestId('pin Cottonwood Wash').props.onPress());
    await fireEvent.press(screen.getAllByRole('link', { name: 'Open Cottonwood Wash' })[0]);
    await settle();
    expect(app.getPathname()).toBe(`/place/${WASH}`);
  });

  test('two quick taps open one page', async () => {
    const app = await open('/map');
    const link = screen.getByRole('link', { name: 'Open Cottonwood Wash' });
    await fireEvent.press(link);
    await fireEvent.press(link);
    await settle();
    await press('Back');
    expect(app.getPathname()).toBe('/map');
  });

  test('opened by a link there is nothing to go back to, so Back goes to the map', async () => {
    const app = await open();
    await press('Back');
    expect(app.getPathname()).toBe('/map');
  });
});

describe('following, signed out', () => {
  test('asks for sign-in, comes back to this place, and follows only when asked again', async () => {
    hasHandle();
    const app = await open('/map');
    await fireEvent.press(screen.getByRole('link', { name: 'Open Cottonwood Wash' }));
    await settle();
    await press(FOLLOW);
    expect(app.getPathname()).toBe('/sign-in');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'a@example.invalid');
    await press('Send code');
    await fireEvent.changeText(screen.getByLabelText('Code'), '123456');
    await press('Sign in');
    expect(app.getPathname()).toBe(`/place/${WASH}`);
    expect(mockData.followPlace).not.toHaveBeenCalled();
    await press(FOLLOW);
    expect(mockData.followPlace.mock.calls).toEqual([[WASH, ANA]]);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    await press('Back');
    expect(app.getPathname()).toBe('/map');
  });

  test('a session that cannot be read is not taken for signed out', async () => {
    const app = await open();
    mockAuth.getSession.mockResolvedValue({ data: { session: null }, error: new Error('offline') });
    await press(FOLLOW);
    expect(app.getPathname()).toBe(`/place/${WASH}`);
    expect(screen.getByRole('alert')).toHaveTextContent('Your sign-in could not be checked. Check your connection, then try again.');
  });

  test('someone who has left meanwhile is not taken to sign-in', async () => {
    const app = await open('/map');
    await fireEvent.press(screen.getByRole('link', { name: 'Open Cottonwood Wash' }));
    await settle();
    const session = deferred<unknown>();
    mockAuth.getSession.mockReturnValue(session.promise);
    await press(FOLLOW);
    await act(async () => router.back());
    await act(async () => session.resolve({ data: { session: null }, error: null }));
    expect(app.getPathname()).toBe('/map');
  });
});

describe('following, signed in', () => {
  beforeEach(() => {
    mockAuth.session = { user: { id: ANA } };
    hasHandle();
  });

  test('follows and unfollows, and says so', async () => {
    await open();
    await press(FOLLOW);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(FOLLOWING);
    await press(UNFOLLOW);
    expect(mockData.unfollowPlace.mock.calls).toEqual([[WASH, ANA]]);
    expect(screen.queryByText(FOLLOWING)).toBeNull();
    expect(announce).toHaveBeenLastCalledWith('You no longer follow this place.');
  });

  test('someone who already follows it sees that, and nothing before it is known', async () => {
    const read = deferred<boolean>();
    mockData.isFollowing.mockReturnValue(read.promise);
    await open();
    expect(button(FOLLOW)).toBeDisabled();
    await press(FOLLOW);
    expect(mockData.followPlace).not.toHaveBeenCalled();
    await act(async () => read.resolve(true));
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(button(UNFOLLOW)).toBeEnabled();
  });

  test('two taps before anything is drawn follow once', async () => {
    const write = deferred();
    mockData.followPlace.mockReturnValue(write.promise);
    await open();
    const { onClick } = button(FOLLOW).props;
    await act(async () => {
      onClick({ stopPropagation() {} });
      onClick({ stopPropagation() {} });
    });
    await settle();
    expect(mockData.followPlace).toHaveBeenCalledTimes(1);
    // Not shown until it is so.
    expect(screen.queryByText(FOLLOWING)).toBeNull();
    await act(async () => write.resolve());
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
  });

  test('a follow that failed is not shown, and can be tried again', async () => {
    mockData.followPlace.mockRejectedValueOnce(new ReadError('refused', '500'));
    await open();
    await press(FOLLOW);
    expect(screen.queryByText(FOLLOWING)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('You do not follow this place yet: Magora had a problem. Try again in a while.');
    await press(FOLLOW);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a follow whose answer was lost is looked up, not guessed', async () => {
    const { getMockImplementation } = mockData.followPlace;
    const save = getMockImplementation.call(mockData.followPlace)!;
    mockData.followPlace.mockImplementationOnce(async (...args) => {
      await save(...args);
      throw new ReadError('unreachable');
    });
    await open();
    await press(FOLLOW);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('when that cannot be looked up either, it says that it does not know', async () => {
    mockData.followPlace.mockRejectedValueOnce(new ReadError('unreachable'));
    await open();
    mockData.isFollowing.mockRejectedValueOnce(new ReadError('unreachable'));
    await press(FOLLOW);
    expect(screen.queryByText(FOLLOWING)).toBeNull();
    expect(screen.queryByRole('button', { name: FOLLOW })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Magora could not check whether you follow this place. Check your connection, then try again.');
    await press('Check again');
    expect(button(FOLLOW)).toBeEnabled();
  });

  test('an unfollow that failed still shows the follow', async () => {
    await open();
    await press(FOLLOW);
    mockData.unfollowPlace.mockRejectedValueOnce(new ReadError('unreachable'));
    await press(UNFOLLOW);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent('You still follow this place: check your connection, then try again.');
  });

  test('a read under way when the follow is made does not undo it', async () => {
    await open();
    const old = deferred<boolean>();
    mockData.isFollowing.mockReturnValueOnce(old.promise);
    await act(async () => router.push('/today'));
    await act(async () => router.back());
    await press(FOLLOW);
    await act(async () => old.resolve(false));
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
  });

  test("another account that signs in sees its own follow, not the last one's", async () => {
    await open();
    await press(FOLLOW);
    await signedInAs(BEN);
    await settle();
    expect(screen.queryByText(FOLLOWING)).toBeNull();
    expect(mockData.isFollowing.mock.lastCall!.slice(0, 2)).toEqual([WASH, BEN]);
    await signedInAs(null);
    await settle();
    expect(button(FOLLOW)).toBeEnabled();
  });

  test('a follow that ends after another account signed in is not shown as theirs', async () => {
    const write = deferred();
    mockData.followPlace.mockReturnValue(write.promise);
    await open();
    await press(FOLLOW);
    await signedInAs(BEN);
    await act(async () => write.resolve());
    await settle();
    expect(screen.queryByText(FOLLOWING)).toBeNull();
    expect(button(FOLLOW)).toBeEnabled();
  });

  test('nothing about one account is said to the next that signs in meanwhile', async () => {
    await open();
    await press(FOLLOW);
    const gone = deferred();
    mockData.unfollowPlace.mockReturnValueOnce(gone.promise);
    await press(UNFOLLOW);
    await signedInAs(BEN);
    await act(async () => gone.resolve());
    await settle();
    expect(screen.queryByText('You no longer follow this place.')).toBeNull();
    const profile = deferred<null>();
    mockData.myListener.mockReturnValueOnce(profile.promise);
    await press(FOLLOW);
    await signedInAs(ANA);
    await act(async () => profile.reject(new ReadError('unreachable')));
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a check that fails after the account changed under a tap can still be made again', async () => {
    await open();
    const session = deferred<unknown>();
    mockAuth.getSession.mockReturnValueOnce(session.promise);
    await press(FOLLOW);
    await signedInAs(BEN);
    mockData.isFollowing.mockRejectedValueOnce(new ReadError('unreachable'));
    await act(async () => session.resolve({ data: { session: mockAuth.session }, error: null }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Magora could not check/);
    await press('Check again');
    expect(button(FOLLOW)).toBeEnabled();
    expect(mockData.followPlace).not.toHaveBeenCalled();
  });

  test('a session that is only read at the tap is not a change of account', async () => {
    mockAuth.session = null;
    await open();
    mockAuth.getSession.mockImplementationOnce(async () => {
      mockAuth.session = { user: { id: ANA } };
      mockAuth.listeners.forEach((tell) => tell('TOKEN_REFRESHED', mockAuth.session));
      return { data: { session: mockAuth.session }, error: null };
    });
    await press(FOLLOW);
    await settle();
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('what was said about the last tap goes once the server says otherwise', async () => {
    const leaveAndReturn = async () => {
      await act(async () => router.push('/today'));
      await act(async () => router.back());
      await settle();
    };
    await open();
    await press(FOLLOW);
    await press(UNFOLLOW);
    // Followed again in the portal.
    mockData.isFollowing.mockResolvedValueOnce(true);
    await leaveAndReturn();
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(screen.queryByText('You no longer follow this place.')).toBeNull();
    // An unfollow that fails here, and is then made in the portal.
    mockData.unfollowPlace.mockRejectedValueOnce(new ReadError('refused'));
    mockData.isFollowing.mockResolvedValueOnce(true);
    await press(UNFOLLOW);
    expect(screen.getByRole('alert')).toHaveTextContent(/^You still follow/);
    mockData.isFollowing.mockResolvedValueOnce(false);
    await leaveAndReturn();
    expect(screen.queryByRole('alert')).toBeNull();
    // And a follow that fails here.
    mockData.followPlace.mockRejectedValueOnce(new ReadError('refused'));
    await press(FOLLOW);
    expect(screen.getByRole('alert')).toHaveTextContent(/^You do not follow/);
    mockData.isFollowing.mockResolvedValueOnce(true);
    await leaveAndReturn();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
  });

  test('a check that fails is forgotten once one works, and hides nothing that is known', async () => {
    mockData.isFollowing.mockRejectedValueOnce(new ReadError('unreachable'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Magora could not check/);
    const leaveAndReturn = async () => {
      await act(async () => router.push('/today'));
      await act(async () => router.back());
      await settle();
    };
    await leaveAndReturn();
    expect(screen.queryByRole('alert')).toBeNull();
    await press(FOLLOW);
    mockData.isFollowing.mockRejectedValueOnce(new ReadError('unreachable'));
    await leaveAndReturn();
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(button(UNFOLLOW)).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('another account that the page does not know of yet is not followed for', async () => {
    await open();
    // Another browser tab signed in, and this one has not been told.
    mockAuth.session = { user: { id: BEN } };
    await press(FOLLOW);
    expect(mockData.followPlace).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Your sign-in has changed. Try again.');
  });

  test('a profile that cannot be read never opens the sheet', async () => {
    mockData.myListener.mockRejectedValue(new ReadError('unreachable'));
    await open();
    await press(FOLLOW);
    expect(screen.queryByText(SHEET)).toBeNull();
    expect(mockData.followPlace).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('You do not follow this place yet: check your connection, then try again.');
  });

  test('a server that says the account is another one is believed', async () => {
    mockData.followPlace.mockRejectedValueOnce(new ReadError('refused', '42501'));
    await open();
    await press(FOLLOW);
    expect(screen.queryByText(FOLLOWING)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Your sign-in has changed. Try again.');
  });

  test('a failed check of one account is not shown to the next while it is checked', async () => {
    mockData.isFollowing.mockRejectedValueOnce(new ReadError('unreachable'));
    await open();
    expect(screen.getByRole('alert')).toBeTruthy();
    mockData.isFollowing.mockReturnValueOnce(new Promise(() => {}));
    await signedInAs(BEN);
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a place removed meanwhile: the page finds out', async () => {
    await open();
    mockData.followPlace.mockRejectedValue(new ReadError('refused', '23503'));
    mockData.placeNotice.mockRejectedValue(new NoPlaceError());
    await press(FOLLOW);
    expect(screen.queryByText(SHEET)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Magora has no place at this link/);
  });
});

describe('claiming a handle', () => {
  beforeEach(() => {
    mockAuth.session = { user: { id: ANA } };
  });
  const type = (text: string) => fireEvent.changeText(screen.getByLabelText('Handle'), text);

  async function openSheet() {
    await open();
    await press(FOLLOW);
    expect(screen.getByRole('header', { name: SHEET })).toBeTruthy();
  }

  test('a person with no profile claims one, and the follow goes through once', async () => {
    await openSheet();
    expect(mockData.followPlace).not.toHaveBeenCalled();
    await type(' Cactus_Wren ');
    await press(CLAIM);
    expect(mockData.claimHandle.mock.calls).toEqual([[ANA, 'cactus_wren']]);
    expect(mockData.followPlace.mock.calls).toEqual([[WASH, ANA]]);
    expect(mockData.claimHandle.mock.invocationCallOrder[0]).toBeLessThan(mockData.followPlace.mock.invocationCallOrder[0]);
    expect(screen.queryByText(SHEET)).toBeNull();
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(screen.getByText('Your handle is @cactus_wren.')).toBeTruthy();
  });

  test('before they confirm, it says what becomes public', async () => {
    await openSheet();
    const sheet = inSheet();
    expect(sheet.getByText('Your handle is public. It goes on every Listen you post, and on those you have already posted.')).toBeTruthy();
    expect(sheet.getByText('On the Magora portal it gets a page with those Listens, a map of where they were made, and any listening posts you own.')).toBeTruthy();
    expect(sheet.getByText('A follow adds to the public count of followers of a place. That it was you is not shown, unless you turn that on in the portal.')).toBeTruthy();
    expect(sheet.getByText('This app cannot change or remove a handle once you claim it.')).toBeTruthy();
  });

  test('another screen that opens over it closes it', async () => {
    await openSheet();
    await act(async () => router.push('/today'));
    await act(async () => router.back());
    await settle();
    expect(screen.queryByText(SHEET)).toBeNull();
  });

  test('Not now claims and follows nothing', async () => {
    await openSheet();
    await type('wren');
    await press('Not now');
    expect(screen.queryByText(SHEET)).toBeNull();
    expect(mockData.claimHandle).not.toHaveBeenCalled();
    expect(mockData.followPlace).not.toHaveBeenCalled();
    expect(button(FOLLOW)).toBeEnabled();
  });

  test.each([
    ['', 'Choose a handle for your field journal.'],
    ['ab', 'Use 3–24 lowercase letters, numbers, or underscores.'],
    ['admin', 'That handle is reserved. Pick another one.'],
  ])('%j is refused before it is sent', async (handle, message) => {
    await openSheet();
    await type(handle);
    await press(CLAIM);
    expect(inSheet().getByRole('alert')).toHaveTextContent(message);
    expect(announce).toHaveBeenLastCalledWith(message);
    expect(mockData.claimHandle).not.toHaveBeenCalled();
  });

  test.each([
    ['23505', 'refused', 'That handle is already taken. Try another.'],
    ['23514', 'refused', 'That handle is not allowed. Try another.'],
    [undefined, 'unreachable', 'Your handle could not be claimed. Check your connection, then try again.'],
    ['XX000', 'refused', 'Your handle could not be claimed. Magora had a problem. Try again in a while.'],
  ] as const)('an error (%s, %s) stays in the sheet, follows nothing and can be tried again', async (code, problem, message) => {
    mockData.claimHandle.mockRejectedValueOnce(new ReadError(problem, code));
    await openSheet();
    await type('wren');
    await press(CLAIM);
    expect(inSheet().getByRole('alert')).toHaveTextContent(message);
    expect(mockData.followPlace).not.toHaveBeenCalled();
    await type('wren2');
    expect(inSheet().queryByRole('alert')).toBeNull();
    await press(CLAIM);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(mockData.followPlace).toHaveBeenCalledTimes(1);
  });

  test('a claim whose answer was lost is found, and the follow goes on', async () => {
    const save = mockData.claimHandle.getMockImplementation()!;
    mockData.claimHandle.mockImplementationOnce(async (...args) => {
      await save(...args);
      throw new ReadError('unreachable');
    });
    await openSheet();
    await type('wren');
    await press(CLAIM);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(mockData.claimHandle).toHaveBeenCalledTimes(1);
  });

  test('someone who claimed one elsewhere meanwhile is told which they have', async () => {
    await openSheet();
    mockData.claimHandle.mockRejectedValue(new ReadError('refused', '23505'));
    mockData.myListener.mockResolvedValue({ id: ANA, handle: 'older' });
    await type('newer');
    await press(CLAIM);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
    expect(screen.getByText('Your handle is @older.')).toBeTruthy();
  });

  test('when it cannot tell whether the claim worked, it says so', async () => {
    await openSheet();
    mockData.claimHandle.mockRejectedValueOnce(new ReadError('unreachable'));
    mockData.myListener.mockRejectedValueOnce(new ReadError('unreachable'));
    await type('wren');
    await press(CLAIM);
    expect(inSheet().getByRole('alert')).toHaveTextContent('Magora could not tell whether that worked. Check your connection, then try again.');
  });

  test('a claim that worked and a follow that did not: both are said', async () => {
    mockData.followPlace.mockRejectedValueOnce(new ReadError('unreachable'));
    await openSheet();
    await type('wren');
    await press(CLAIM);
    expect(screen.queryByText(SHEET)).toBeNull();
    expect(screen.getByText('Your handle is @wren.')).toBeTruthy();
    expect(screen.queryByText(FOLLOWING)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/^You do not follow this place yet/);
    // The handle is not asked for again.
    await press(FOLLOW);
    expect(mockData.claimHandle).toHaveBeenCalledTimes(1);
    expect(screen.getByText(FOLLOWING)).toBeTruthy();
  });

  test('an error is about the handle that was sent, which cannot be typed over meanwhile', async () => {
    const claim = deferred<unknown>();
    mockData.claimHandle.mockReturnValue(claim.promise);
    await openSheet();
    await type('wren');
    const submit = screen.getByLabelText('Handle').props.onSubmitEditing;
    await act(async () => void submit());
    await type('gull');
    await act(async () => claim.reject(new ReadError('refused', '23505')));
    await settle();
    expect(inSheet().getByRole('alert')).toHaveTextContent('That handle is already taken. Try another.');
    expect(screen.getByLabelText('Handle').props.value).toBe('wren');
    await type('gull');
    expect(screen.getByLabelText('Handle').props.value).toBe('gull');
  });

  test('two taps claim once, and the sheet cannot be left meanwhile', async () => {
    const claim = deferred<unknown>();
    mockData.claimHandle.mockReturnValue(claim.promise);
    await openSheet();
    await type('wren');
    const submit = screen.getByLabelText('Handle').props.onSubmitEditing;
    await act(async () => {
      submit();
      submit();
    });
    await press('Not now');
    expect(mockData.claimHandle).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SHEET)).toBeTruthy();
    await act(async () => claim.resolve({ id: ANA, handle: 'wren' }));
    await settle();
    expect(mockData.followPlace).toHaveBeenCalledTimes(1);
  });

  test('the next account is not told the handle, or the follow, of the last', async () => {
    await openSheet();
    await type('wren');
    await press(CLAIM);
    await press(UNFOLLOW);
    expect(screen.getByText('Your handle is @wren.')).toBeTruthy();
    expect(screen.getByText('You no longer follow this place.')).toBeTruthy();
    await signedInAs(BEN);
    await settle();
    expect(screen.queryByText(/Your handle is/)).toBeNull();
    expect(screen.queryByText('You no longer follow this place.')).toBeNull();
  });

  test('a claim that ends after another account signed in is not shown to it, and follows nothing', async () => {
    const claim = deferred<unknown>();
    mockData.claimHandle.mockReturnValue(claim.promise);
    await openSheet();
    await type('wren');
    const submit = screen.getByLabelText('Handle').props.onSubmitEditing;
    // Not awaited: it ends with the claim.
    await act(async () => void submit());
    expect(mockData.claimHandle).toHaveBeenCalledTimes(1);
    await signedInAs(BEN);
    await act(async () => claim.resolve({ id: ANA, handle: 'wren' }));
    await settle();
    expect(screen.queryByText(/Your handle is/)).toBeNull();
    expect(mockData.followPlace).not.toHaveBeenCalled();
    expect(button(FOLLOW)).toBeEnabled();
  });

  test("closing it moves a screen reader back to the button, but not to one that is no longer in front", async () => {
    const send = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    await openSheet();
    send.mockClear();
    await press('Not now');
    expect(send.mock.calls.map(([, event]) => event)).toEqual(['focus']);
    await press(FOLLOW);
    send.mockClear();
    await act(async () => router.push('/today'));
    await settle();
    expect(send).not.toHaveBeenCalled();
    send.mockRestore();
  });

  test('another account that signs in closes the sheet, and nothing is claimed for it', async () => {
    await openSheet();
    await type('wren');
    await signedInAs(BEN);
    await settle();
    expect(screen.queryByText(SHEET)).toBeNull();
    // Nor does it open by itself for the first one again.
    await signedInAs(ANA);
    await settle();
    expect(screen.queryByText(SHEET)).toBeNull();
    expect(mockData.claimHandle).not.toHaveBeenCalled();
  });

  test('a session that ended says so', async () => {
    await openSheet();
    mockData.claimHandle.mockRejectedValue(new ReadError('refused', '42501'));
    await type('wren');
    await press(CLAIM);
    expect(screen.queryByText(SHEET)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Your sign-in has changed. Try again.');
    expect(mockData.followPlace).not.toHaveBeenCalled();
  });

  test('a sheet that would open after the person left does not', async () => {
    await open('/map');
    await fireEvent.press(screen.getByRole('link', { name: 'Open Cottonwood Wash' }));
    await settle();
    const read = deferred<null>();
    mockData.myListener.mockReturnValue(read.promise);
    await press(FOLLOW);
    await act(async () => router.back());
    await act(async () => read.resolve(null));
    expect(screen.queryByText(SHEET)).toBeNull();
  });
});

test('one place replaced by another starts afresh', async () => {
  mockAuth.session = { user: { id: ANA } };
  hasHandle();
  await open();
  await press(FOLLOW);
  await press(UNFOLLOW);
  expect(screen.getByText('You no longer follow this place.')).toBeTruthy();
  const { node } = notice();
  mockData.placeNotice.mockResolvedValue(notice({ node: { ...node, id: MESA, name: 'Mesa Trail post' } }));
  // The same screen, with another id.
  await act(async () => router.setParams({ id: MESA }));
  await settle();
  expect(screen.getByRole('header', { name: 'Mesa Trail post' })).toBeTruthy();
  expect(screen.queryByText('You no longer follow this place.')).toBeNull();
});
