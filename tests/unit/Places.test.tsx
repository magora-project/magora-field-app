// The Places tab with its read replaced. The real one runs in
// tests/contract/places.contract.test.ts, and the web build in tests/smoke/places.smoke.spec.ts.
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, AppState } from 'react-native';

import RootLayout from '../../app/_layout';
import TabsLayout from '../../app/(tabs)/_layout';
import PlacesTab from '../../app/(tabs)/places';
import SignIn from '../../app/sign-in';
import type { PlaceNode } from '../../src/data/place';
import { ReadError } from '../../src/data/read';

const WASH = '20000000-0000-4000-8000-000000000001';
const ANA = 'ana';
const BEN = 'ben';

const mockPlaces = jest.fn();
jest.mock('../../src/data/places', () => ({ followedPlaces: (...args: unknown[]) => mockPlaces(...args) }));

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
      signInWithOtp: async () => ({ error: null }),
      verifyOtp: async () => {
        mockAuth.session = { user: { id: 'ana' } };
        mockAuth.listeners.forEach((tell) => tell('SIGNED_IN', mockAuth.session));
        return { data: { session: mockAuth.session }, error: null };
      },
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
const unreadable = { data: { session: null }, error: new Error('offline') };

const place = (name: string, over: Partial<PlaceNode> = {}): PlaceNode => ({
  id: name,
  name,
  habitat_type: 'Riparian',
  elevation_m: 2200,
  elevation_unit: 'ft',
  is_active: true,
  ...over,
});

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/today': () => null,
  '(tabs)/map': () => null,
  '(tabs)/listen': () => null,
  '(tabs)/places': PlacesTab,
  '(tabs)/journal': () => null,
  'place/[id]': () => null,
  'sign-in': SignIn,
};

const settle = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));
async function open() {
  const app = await renderRouter(routes, { initialUrl: '/places' });
  await settle();
  return app;
}
const button = (name: string) => screen.queryByRole('button', { name });
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const leaveAndComeBack = async () => {
  await act(async () => router.navigate('/map'));
  await act(async () => router.navigate('/places'));
  await settle();
};

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
const never = () => new Promise<never>(() => {});

const SIGNED_OUT = 'Follow a place and it will be here.';
const NONE = 'You do not follow a place yet.';
const LOOKING = 'Looking…';
const UNREAD = 'Your sign-in could not be checked. Check your connection, then try again.';
const OLD = 'What is shown may be old.';

/** Neither of the texts that say there is nothing here. */
function claimsNothing() {
  expect(screen.queryByText(SIGNED_OUT)).toBeNull();
  expect(screen.queryByText(NONE)).toBeNull();
  expect(button('Sign in')).toBeNull();
  // In every state.
  expect(screen.getByRole('header', { name: 'Places' })).toBeTruthy();
}

const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level));
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
const appState = jest.spyOn(AppState, 'addEventListener');

beforeEach(() => {
  jest.useFakeTimers();
  mockAuth.session = { user: { id: ANA } };
  mockAuth.loaded = true;
  mockAuth.listeners.clear();
  mockAuth.getSession.mockReset().mockImplementation(async () => ({ data: { session: mockAuth.session }, error: null }));
  mockPlaces.mockReset().mockImplementation(async (id) => [place(`${id}'s wash`)]);
  logs.forEach((spy) => spy.mockClear());
  announce.mockClear();
  appState.mockClear();
});
afterEach(() => {
  logs.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  jest.useRealTimers();
});

describe('what it shows', () => {
  test('signed out: how to fill it, the map, and nothing read', async () => {
    mockAuth.session = null;
    const app = await open();
    expect(screen.getByRole('header', { name: 'Places' })).toBeTruthy();
    expect(screen.getByText(SIGNED_OUT)).toBeTruthy();
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockPlaces).not.toHaveBeenCalled();
    await press('Open the map');
    expect(app.getPathname()).toBe('/map');
  });

  test('signing in from here comes back here, to the list', async () => {
    mockAuth.session = null;
    const app = await open();
    await press('Sign in');
    expect(app.getPathname()).toBe('/sign-in');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'ana@example.invalid');
    await press('Send code');
    await fireEvent.changeText(screen.getByLabelText('Code'), '123456');
    await press('Sign in');
    expect(app.getPathname()).toBe('/places');
    expect(screen.getByText("ana's wash")).toBeTruthy();
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
  });

  test('no follows: it says so, with the map', async () => {
    mockPlaces.mockResolvedValue([]);
    const app = await open();
    expect(screen.getByRole('header', { name: 'Places' })).toBeTruthy();
    expect(screen.getByText(NONE)).toBeTruthy();
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
    expect(button('Sign in')).toBeNull();
    await press('Open the map');
    expect(app.getPathname()).toBe('/map');
  });

  test('some: each place and what it is, also offline, in the order given, opening its page', async () => {
    mockPlaces.mockResolvedValue([
      place('Mesa Trail post', { habitat_type: null, elevation_m: null, is_active: false }),
      place('Cottonwood Wash', { id: WASH }),
    ]);
    const app = await open();
    expect(mockPlaces).toHaveBeenCalledWith(ANA, expect.anything());
    expect(screen.getByRole('header', { name: 'Places' })).toBeTruthy();
    expect(screen.getByText('You follow 2 places.')).toBeTruthy();
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    // The name a screen reader says holds the details too.
    expect(links[0]).toBe(screen.getByRole('link', { name: /Mesa Trail post.*Place · offline, no longer listening/ }));
    // Stopping is on the place's page.
    expect(screen.queryByRole('button', { name: /follow/i })).toBeNull();
    await fireEvent.press(screen.getByRole('link', { name: /Cottonwood Wash.*Place · Riparian · 2200 ft/ }));
    expect(app.getPathname()).toBe(`/place/${WASH}`);
  });

  test('one place is one place', async () => {
    await open();
    expect(screen.getByText('You follow 1 place.')).toBeTruthy();
  });
});

describe('loading and failing', () => {
  test('until there is an answer it is looking, neither empty nor signed out', async () => {
    const slow = deferred<PlaceNode[]>();
    mockPlaces.mockReturnValue(slow.promise);
    await open();
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
    await act(async () => slow.resolve([]));
    expect(screen.getByText(NONE)).toBeTruthy();
    expect(screen.queryByText(LOOKING)).toBeNull();
    expect(announce).toHaveBeenLastCalledWith(NONE);
  });

  test.each([
    ['unreachable', 'Your places could not be loaded. Check your connection, then try again.'],
    ['refused', 'Your places could not be loaded. Magora had a problem. Try again in a while.'],
  ] as const)('%s: it says so, and a retry works', async (problem, message) => {
    mockPlaces.mockRejectedValueOnce(new ReadError(problem));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(announce).toHaveBeenLastCalledWith(message);
    expect(screen.queryByText(LOOKING)).toBeNull();
    claimsNothing();
    await press('Try again');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText("ana's wash")).toBeTruthy();
    expect(announce).toHaveBeenLastCalledWith('You follow 1 place.');
  });

  test('a failed refresh keeps the list and says that it may be old, also while trying again', async () => {
    await open();
    mockPlaces.mockRejectedValueOnce(new ReadError('unreachable'));
    await leaveAndComeBack();
    expect(screen.getByRole('alert')).toHaveTextContent(`Your places could not be loaded. Check your connection, then try again. ${OLD}`);
    expect(screen.getByText("ana's wash")).toBeTruthy();
    // It may no longer be so.
    expect(screen.queryByText('You follow 1 place.')).toBeNull();
    const slow = deferred<PlaceNode[]>();
    mockPlaces.mockReturnValueOnce(slow.promise);
    await press('Try again');
    expect(screen.getByText(`${LOOKING} ${OLD}`)).toBeTruthy();
    expect(screen.getByText("ana's wash")).toBeTruthy();
    await act(async () => slow.resolve([place('Mesa Trail post')]));
    expect(screen.getByText('You follow 1 place.')).toBeTruthy();
    expect(screen.queryByText("ana's wash")).toBeNull();
  });

  test('a failed refresh of an empty list is not empty', async () => {
    mockPlaces.mockResolvedValueOnce([]).mockRejectedValue(new ReadError('refused'));
    await open();
    await leaveAndComeBack();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText(new RegExp(OLD))).toBeNull();
    claimsNothing();
  });
});

describe('who is looking', () => {
  test('while the stored session loads it is not signed out', async () => {
    mockAuth.loaded = false;
    const stored = deferred<unknown>();
    mockAuth.getSession.mockReturnValueOnce(stored.promise);
    await open();
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
    expect(mockPlaces).not.toHaveBeenCalled();
    await act(async () => stored.resolve({ data: { session: mockAuth.session }, error: null }));
    claimsNothing();
    await signedInAs(ANA);
    await settle();
    expect(screen.getByText("ana's wash")).toBeTruthy();
  });

  test('a session that cannot be read is not shown as signed out', async () => {
    mockAuth.loaded = false;
    mockAuth.getSession.mockResolvedValueOnce(unreadable);
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(UNREAD);
    claimsNothing();
    expect(mockPlaces).not.toHaveBeenCalled();
    mockAuth.session = null;
    await press('Try again');
    expect(screen.getByText(SIGNED_OUT)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('nor one that can no longer be read, after signed out was shown', async () => {
    mockAuth.session = null;
    await open();
    mockAuth.getSession.mockResolvedValueOnce(unreadable).mockReturnValue(never());
    await leaveAndComeBack();
    expect(screen.getByRole('alert')).toHaveTextContent(UNREAD);
    claimsNothing();
    await press('Try again');
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
  });

  test('a session that can no longer be read keeps the list, marked as possibly old', async () => {
    await open();
    mockAuth.getSession.mockResolvedValue(unreadable);
    await leaveAndComeBack();
    expect(screen.getByRole('alert')).toHaveTextContent(`${UNREAD} ${OLD}`);
    expect(screen.getByText("ana's wash")).toBeTruthy();
    // Not as no one, who follows nothing.
    expect(mockPlaces).toHaveBeenCalledTimes(1);
  });

  test("another account never sees the last one's list", async () => {
    await open();
    const next = deferred<PlaceNode[]>();
    mockPlaces.mockReturnValue(next.promise);
    await signedInAs(BEN);
    expect(screen.queryByText("ana's wash")).toBeNull();
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
    expect(mockPlaces).toHaveBeenLastCalledWith(BEN, expect.anything());
    await act(async () => next.resolve([place('Mesa Trail post')]));
    expect(screen.getByText('Mesa Trail post')).toBeTruthy();
  });

  test('nor while the next session is still being read, nor in the first frame', async () => {
    await open();
    mockAuth.getSession.mockReturnValue(never());
    const said = announce.mock.calls.length;
    await signedInAs(BEN);
    expect(screen.queryByText("ana's wash")).toBeNull();
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
    expect(announce.mock.calls.slice(said)).toEqual([[LOOKING]]);
  });

  test("nor when the last one's answer arrives late", async () => {
    const late = deferred<PlaceNode[]>();
    mockPlaces.mockReturnValueOnce(late.promise);
    await open();
    await signedInAs(BEN);
    await settle();
    expect(mockPlaces.mock.calls[0][1].aborted).toBe(true);
    await act(async () => late.resolve([place("ana's wash")]));
    expect(screen.queryByText("ana's wash")).toBeNull();
    expect(screen.getByText("ben's wash")).toBeTruthy();
  });

  test('nor when it arrives in the same moment as the switch', async () => {
    const late = deferred<PlaceNode[]>();
    mockPlaces.mockReturnValueOnce(late.promise).mockReturnValue(never());
    await open();
    await act(async () => {
      mockAuth.session = { user: { id: BEN } };
      late.resolve([place("ana's wash")]);
      mockAuth.listeners.forEach((tell) => tell('SIGNED_IN', mockAuth.session));
    });
    await settle();
    expect(screen.queryByText("ana's wash")).toBeNull();
    expect(screen.getByText(LOOKING)).toBeTruthy();
  });

  test('nor when only the stored session names the next one yet', async () => {
    await open();
    mockAuth.session = { user: { id: BEN } };
    mockPlaces.mockReturnValue(never());
    await leaveAndComeBack();
    expect(screen.queryByText("ana's wash")).toBeNull();
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
  });

  test('nor its problem', async () => {
    mockPlaces.mockRejectedValueOnce(new ReadError('refused')).mockReturnValue(never());
    await open();
    expect(screen.getByRole('alert')).toBeTruthy();
    await signedInAs(BEN);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(LOOKING)).toBeTruthy();
  });

  test('after signing out the list goes at once, before that has been checked', async () => {
    await open();
    const stored = deferred<unknown>();
    mockAuth.getSession.mockReturnValueOnce(stored.promise);
    await signedInAs(null);
    expect(screen.queryByText("ana's wash")).toBeNull();
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
    await act(async () => stored.resolve({ data: { session: null }, error: null }));
    expect(screen.getByText(SIGNED_OUT)).toBeTruthy();
  });

  test('nor is someone who has just signed in shown as signed out', async () => {
    mockAuth.session = null;
    await open();
    mockAuth.getSession.mockReturnValue(never());
    await signedInAs(ANA);
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
  });

  test('a stored session that is gone is signed out, even if the app was not told', async () => {
    await open();
    mockAuth.session = null;
    await leaveAndComeBack();
    expect(screen.queryByText("ana's wash")).toBeNull();
    expect(screen.getByText(SIGNED_OUT)).toBeTruthy();
  });

  test('a late answer about who is signed in does not take away a newer list', async () => {
    const late = deferred<unknown>();
    mockAuth.getSession.mockReturnValueOnce(late.promise);
    await open();
    await leaveAndComeBack();
    await act(async () => late.resolve({ data: { session: null }, error: null }));
    expect(screen.getByText("ana's wash")).toBeTruthy();
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
  });

  test('a refreshed token of the same account reads nothing again', async () => {
    await open();
    await signedInAs(ANA);
    await settle();
    expect(mockPlaces).toHaveBeenCalledTimes(1);
  });
});

describe('keeping up', () => {
  test("a follow made or stopped on a place's page shows on return", async () => {
    mockPlaces.mockResolvedValueOnce([place('Cottonwood Wash', { id: WASH })]).mockResolvedValueOnce([]);
    const app = await open();
    await fireEvent.press(screen.getByRole('link', { name: /Cottonwood Wash/ }));
    expect(app.getPathname()).toBe(`/place/${WASH}`);
    await act(async () => router.back());
    await settle();
    expect(screen.getByText(NONE)).toBeTruthy();
    expect(screen.queryByText('Cottonwood Wash')).toBeNull();
    // What was empty before may be so no longer: it is not said again before there is an answer.
    const slow = deferred<PlaceNode[]>();
    mockPlaces.mockReturnValueOnce(slow.promise);
    await leaveAndComeBack();
    expect(screen.getByText(LOOKING)).toBeTruthy();
    claimsNothing();
    await act(async () => slow.resolve([place('Mesa Trail post')]));
    expect(screen.getByText('Mesa Trail post')).toBeTruthy();
  });

  test('on return nothing old is said, only what is true by then', async () => {
    mockPlaces.mockResolvedValueOnce([]);
    await open();
    announce.mockClear();
    await leaveAndComeBack();
    expect(announce.mock.calls).toEqual([[LOOKING], ['You follow 1 place.']]);
    announce.mockClear();
    mockPlaces.mockResolvedValueOnce([]);
    await leaveAndComeBack();
    expect(announce.mock.calls).toEqual([[NONE]]);
    // Nor an old problem.
    mockPlaces.mockRejectedValueOnce(new ReadError('refused'));
    await leaveAndComeBack();
    announce.mockClear();
    await leaveAndComeBack();
    expect(announce.mock.calls).toEqual([[LOOKING], ['You follow 1 place.']]);
  });

  test('it is read again when the app comes to the front, keeps the list meanwhile, and says nothing', async () => {
    await open();
    announce.mockClear();
    const slow = deferred<PlaceNode[]>();
    mockPlaces.mockReturnValueOnce(slow.promise);
    await act(async () => appState.mock.calls.forEach(([, tell]) => tell('active')));
    await settle();
    expect(mockPlaces).toHaveBeenCalledTimes(2);
    expect(screen.getByText("ana's wash")).toBeTruthy();
    expect(screen.queryByText(LOOKING)).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    await act(async () => slow.resolve([place('Mesa Trail post')]));
    expect(screen.queryByText("ana's wash")).toBeNull();
  });

  test('nothing is read for the app coming to the front while another tab is open', async () => {
    const stop = jest.fn();
    appState.mockReturnValueOnce({ remove: stop });
    await open();
    expect(stop).not.toHaveBeenCalled();
    await act(async () => router.navigate('/map'));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('signed out stays on the screen while it is checked again', async () => {
    mockAuth.session = null;
    await open();
    mockAuth.getSession.mockReturnValue(never());
    await leaveAndComeBack();
    expect(screen.getByText(SIGNED_OUT)).toBeTruthy();
    expect(screen.queryByText(LOOKING)).toBeNull();
  });
});
