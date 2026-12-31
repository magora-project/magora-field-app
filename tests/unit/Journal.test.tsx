// The Journal tab with its reads, its post and its delete replaced. The real ones run in
// tests/contract/journal.contract.test.ts, and the web build in tests/smoke/journal.smoke.spec.ts.
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { AccessibilityInfo, AppState, Platform, StyleSheet } from 'react-native';

import RootLayout from '../../app/_layout';
import TabsLayout from '../../app/(tabs)/_layout';
import JournalTab from '../../app/(tabs)/journal';
import SignIn from '../../app/sign-in';
import type { MyListen } from '../../src/data/journal';
import { ListenError } from '../../src/data/listen';
import { ReadError } from '../../src/data/read';
import { consentLines } from '../../src/listen/consent';
import { onPostNews, tellPostNews } from '../../src/listen/postNews';

const ANA = 'ana';
const BEN = 'ben';

const mockData = { myListens: jest.fn(), myListen: jest.fn(), discardPrivate: jest.fn(), publishListen: jest.fn(), fetchInsight: jest.fn() };
jest.mock('../../src/data/journal', () => ({
  ...jest.requireActual('../../src/data/journal'),
  myListens: (...args: unknown[]) => mockData.myListens(...args),
  myListen: (...args: unknown[]) => mockData.myListen(...args),
  discardPrivate: (...args: unknown[]) => mockData.discardPrivate(...args),
}));
jest.mock('../../src/data/listen', () => ({
  ...jest.requireActual('../../src/data/listen'),
  publishListen: (...args: unknown[]) => mockData.publishListen(...args),
  fetchInsight: (...args: unknown[]) => mockData.fetchInsight(...args),
}));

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
const unreadable = { data: { session: null }, error: new Error('offline') };

const heard = (...names: string[]) => names.map((common_name, i) => ({ common_name, scientific_name: '', confidence: 0.9 - i / 10 }));
let made = 0;
/** A complete draft, 2 hours old, unless `over` says otherwise. */
const listen = (over: Partial<MyListen> = {}): MyListen => ({
  id: `listen-${++made}`,
  detected_at: new Date(Date.now() - 120 * 60_000).toISOString(),
  status: 'complete',
  species: heard('Cactus Wren'),
  published: false,
  range_status: 'plausible',
  session_id: null,
  ...over,
});

const none = () => null;
const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/today': none,
  '(tabs)/map': none,
  '(tabs)/listen': none,
  '(tabs)/places': none,
  '(tabs)/journal': JournalTab,
  'sign-in': SignIn,
};

const settle = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));
async function open() {
  const app = await renderRouter(routes, { initialUrl: '/journal' });
  await settle();
  return app;
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  // Past the moment in which a new screen's buttons ignore a second tap.
  await settle(600);
  await fireEvent.press(button(name));
  await settle();
};
const leaveAndComeBack = async () => {
  await act(async () => router.navigate('/map'));
  await act(async () => router.navigate('/journal'));
  await settle();
};
const title = (name: string) => screen.getByRole('header', { name });

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const POST_ROW = /^Post .+ ago$/;
const POST = 'Post to the map';
const ASK = 'Post this Listen?';
const DISCARD_ROW = /^Discard .+ ago$/;
const DISCARD = 'Discard';
const ASK_DISCARD = 'Discard this Listen?';
const EMPTY = 'You have no Listens yet.';
const SIGN_IN = 'Sign in to see your own Listens here, posted or private.';
const PRIVATE = 'Private: in your account, and not on the map.';
const POSTED = 'Posted: anyone can see it.';
const UNREAD = 'Your sign-in could not be checked. Check your connection, then try again.';

const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level));
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
const appState = jest.spyOn(AppState, 'addEventListener');

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 30, 12));
  mockAuth.session = { user: { id: ANA } };
  mockAuth.loaded = true;
  mockAuth.listeners.clear();
  mockAuth.getSession.mockReset().mockImplementation(async () => ({ data: { session: mockAuth.session }, error: null }));
  mockData.myListens.mockReset().mockResolvedValue([]);
  mockData.myListen.mockReset().mockResolvedValue(null);
  // As on the server: the next read no longer has it.
  mockData.discardPrivate.mockReset().mockImplementation(async () => void mockData.myListens.mockResolvedValue([]));
  mockData.publishListen.mockReset().mockResolvedValue(undefined);
  mockData.fetchInsight.mockReset().mockResolvedValue(null);
  [...logs, announce, focus, appState].forEach((spy) => spy.mockClear());
});
afterEach(() => {
  logs.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  jest.useRealTimers();
});

describe('what it shows', () => {
  test.each([
    ['private', {}, PRIVATE, true, true],
    ['posted', { published: true }, POSTED, false, false],
    [
      'posted but kept off the map',
      { published: true, range_status: 'quarantined' },
      'Posted, but kept off the map: its clearest sound is unusual for this area.',
      false,
      false,
    ],
    [
      'posted with no voice to name',
      { published: true, species: [] },
      'Posted, but the map leaves it out: it has no voice to name.',
      false,
      false,
    ],
    ['with no voice to name', { species: heard('Dog') }, 'Private. It has no voice to name, so there is nothing to post.', false, true],
    [
      'too unsure to name',
      { species: [{ common_name: 'Verdin', scientific_name: '', confidence: 0.29 }] },
      'Private. It has no voice to name, so there is nothing to post.',
      false,
      true,
    ],
    [
      'pending',
      { status: 'pending', species: null },
      'Magora is still working out who was there. Come back in a few minutes.',
      false,
      true,
    ],
    [
      'processing',
      { status: 'processing', species: null },
      'Magora is still working out who was there. Come back in a few minutes.',
      false,
      true,
    ],
    [
      'posted before it was worked out',
      { status: 'pending', species: null, published: true },
      'Magora is still working out who was there. It is posted, and becomes public when that is done.',
      false,
      false,
    ],
    [
      'failed',
      { status: 'failed', species: null },
      'Something went wrong while working out who was there, so there is nothing to post.',
      false,
      true,
    ],
    [
      'from a portal outing',
      { session_id: 'outing' },
      'From an outing on the Magora portal. It is public if that outing is posted, which is done there.',
      false,
      false,
    ],
    [
      'from a portal outing, pending',
      { session_id: 'outing', status: 'pending', species: null },
      'From an outing on the Magora portal. Magora is still working out who was there. Come back in a few minutes.',
      false,
      false,
    ],
    [
      'from a portal outing, and posted by itself',
      { session_id: 'outing', published: true },
      'From an outing on the Magora portal. Posted: anyone can see it.',
      false,
      false,
    ],
  ] as [string, Partial<MyListen>, string, boolean, boolean][])('%s', async (_kind, over, line, canPost, canDiscard) => {
    mockData.myListens.mockResolvedValue([listen(over)]);
    await open();
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: /^Post/ })).toHaveLength(canPost ? 1 : 0);
    expect(screen.queryAllByRole('button', { name: /^Discard/ })).toHaveLength(canDiscard ? 1 : 0);
    expect(screen.queryByText(/draft/i)).toBeNull();
  });

  test.each(['pending', 'processing', 'failed'] as const)('%s with voices all the same: not offered', async (status) => {
    mockData.myListens.mockResolvedValue([listen({ status })]);
    await open();
    expect(screen.getByText('You have 1 Listen.')).toBeTruthy();
    expect(screen.queryByText('Cactus Wren')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Post/ })).toBeNull();
  });

  test('a recording from a portal outing is not a draft and cannot be posted', async () => {
    const draft = listen({ species: heard('Verdin') });
    mockData.myListens.mockResolvedValue([listen({ session_id: 'outing' }), draft]);
    await open();
    expect(screen.getAllByText('Post')).toHaveLength(1);
    expect(screen.getAllByText(PRIVATE)).toHaveLength(1);
    expect(screen.queryByText(/draft/i)).toBeNull();
    await press(POST_ROW);
    await press(POST);
    expect(mockData.publishListen.mock.calls).toEqual([[draft.id]]);
  });

  test('each names its voices, surest first, and when', async () => {
    mockData.myListens.mockResolvedValue([
      listen({ species: heard('Verdin', 'Dog', 'Elf Owl', 'Cactus Wren') }),
      listen({ species: [] }),
      listen({ status: 'pending', species: null }),
      listen({ status: 'failed', species: null, detected_at: new Date(Date.now() - 3 * 86_400_000).toISOString() }),
    ]);
    await open();
    expect(mockData.myListens).toHaveBeenCalledWith(ANA, expect.anything());
    expect(title('Journal')).toBeTruthy();
    expect(screen.getByText('Verdin and 2 others')).toBeTruthy();
    expect(screen.getByText('No voices we could name')).toBeTruthy();
    expect(screen.getByText('No voices yet')).toBeTruthy();
    expect(screen.getByText('We could not hear this one')).toBeTruthy();
    expect(screen.getAllByText('2h ago')).toHaveLength(3);
    expect(screen.getByText('3d ago')).toBeTruthy();
    expect(button('Post Verdin and 2 others, 2h ago')).toBeTruthy();
    expect(button('Discard Verdin and 2 others, 2h ago')).toBeTruthy();
    expect(button('Discard We could not hear this one, 3d ago')).toBeTruthy();
    expect(screen.getByText('You have 4 Listens.')).toBeTruthy();
  });

  test('100 may not be all, and says so', async () => {
    mockData.myListens.mockResolvedValue(Array.from({ length: 100 }, () => listen()));
    await open();
    expect(screen.getByText('These are your 100 newest Listens. There may be older ones.')).toBeTruthy();
    mockData.myListens.mockResolvedValue(Array.from({ length: 99 }, () => listen()));
    await leaveAndComeBack();
    expect(screen.getByText('You have 99 Listens.')).toBeTruthy();
    expect(screen.queryByText(/may be older/)).toBeNull();
  });

  test('none yet: it says so, with a way on', async () => {
    const app = await open();
    expect(screen.getByText(EMPTY)).toBeTruthy();
    await press('Go listen');
    expect(app.getPathname()).toBe('/listen');
  });

  test('signed out: it offers sign-in, which returns here, and reads nothing', async () => {
    mockAuth.session = null;
    const app = await open();
    expect(screen.getByText(SIGN_IN)).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
    await press('Sign in');
    expect(app.getPathname()).toBe('/sign-in');
    expect(app.getSearchParams()).toEqual({ next: '/journal' });
    expect(mockData.myListens).not.toHaveBeenCalled();
  });
});

describe('loading and failing', () => {
  test('until there is an answer it is looking, not empty or signed out', async () => {
    const slow = deferred<MyListen[]>();
    mockData.myListens.mockReturnValue(slow.promise);
    await open();
    expect(screen.getByText('Looking…')).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(screen.queryByText(SIGN_IN)).toBeNull();
    await act(async () => slow.resolve([]));
    expect(screen.getByText(EMPTY)).toBeTruthy();
    expect(announce).toHaveBeenLastCalledWith(EMPTY);
  });

  test.each([
    ['unreachable', 'Your Listens could not be loaded. Check your connection, then try again.'],
    ['refused', 'Your Listens could not be loaded. Magora had a problem. Try again in a while.'],
  ] as const)('%s: it says so, and a retry works', async (problem, message) => {
    mockData.myListens.mockRejectedValueOnce(new ReadError(problem)).mockResolvedValue([listen()]);
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(announce).toHaveBeenCalledWith(message);
    expect(screen.queryByText(EMPTY)).toBeNull();
    await press('Try again');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Cactus Wren')).toBeTruthy();
  });

  test('a failed refresh keeps the list, and says that it may be old', async () => {
    mockData.myListens.mockResolvedValueOnce([listen()]).mockRejectedValueOnce(new ReadError('unreachable'));
    await open();
    await leaveAndComeBack();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded.* What is shown may be old\.$/);
    expect(screen.getByText('Cactus Wren')).toBeTruthy();
    const slow = deferred<MyListen[]>();
    mockData.myListens.mockReturnValue(slow.promise);
    await press('Try again');
    expect(screen.getByText('Looking… What is shown may be old.')).toBeTruthy();
  });

  test('a failed refresh of an empty list does not say that there are none', async () => {
    mockData.myListens.mockResolvedValueOnce([]).mockRejectedValue(new ReadError('unreachable'));
    await open();
    await leaveAndComeBack();
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  test('after a first Listen the old answer is not said again on return', async () => {
    await open();
    announce.mockClear();
    const slow = deferred<MyListen[]>();
    mockData.myListens.mockReturnValue(slow.promise);
    await leaveAndComeBack();
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(announce).not.toHaveBeenCalledWith(EMPTY);
    await act(async () => slow.resolve([listen()]));
    expect(screen.getByText('You have 1 Listen.')).toBeTruthy();
  });

  test('it is read again when the tab or the app comes to the front, and only then', async () => {
    await open();
    expect(mockData.myListens).toHaveBeenCalledTimes(1);
    const tell = (state: 'active' | 'background') =>
      act(async () => appState.mock.calls.filter(([type]) => type === 'change').forEach(([, listener]) => listener(state)));
    await tell('background');
    expect(mockData.myListens).toHaveBeenCalledTimes(1);
    await tell('active');
    expect(mockData.myListens).toHaveBeenCalledTimes(2);
    await leaveAndComeBack();
    expect(mockData.myListens).toHaveBeenCalledTimes(3);
  });

  test('times move on while it is open', async () => {
    mockData.myListens.mockResolvedValue([listen({ detected_at: new Date(Date.now() - 60_000).toISOString() })]);
    await open();
    expect(screen.getByText('1 min ago')).toBeTruthy();
    await settle(120_000);
    expect(screen.getByText('3 min ago')).toBeTruthy();
  });
});

describe('who is looking', () => {
  test('a session that cannot be read is not shown as signed out', async () => {
    mockAuth.loaded = false;
    mockAuth.getSession.mockResolvedValueOnce(unreadable);
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(UNREAD);
    expect(screen.queryByText(SIGN_IN)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(mockData.myListens).not.toHaveBeenCalled();
  });

  test('a session that can no longer be read keeps the list, which may be old', async () => {
    mockData.myListens.mockResolvedValue([listen()]);
    await open();
    mockAuth.getSession.mockResolvedValue(unreadable);
    await leaveAndComeBack();
    expect(screen.getByRole('alert')).toHaveTextContent(`${UNREAD} What is shown may be old.`);
    expect(screen.getByText('Cactus Wren')).toBeTruthy();
  });

  test("another account never sees the last one's Listens, nor does no one", async () => {
    mockData.myListens.mockResolvedValue([listen()]);
    await open();
    mockAuth.getSession.mockReturnValue(new Promise(() => {}));
    await signedInAs(BEN);
    expect(screen.queryByText('Cactus Wren')).toBeNull();
    expect(screen.getByText('Looking…')).toBeTruthy();
    await signedInAs(null);
    expect(screen.queryByText('Cactus Wren')).toBeNull();
    expect(screen.getByText('Looking…')).toBeTruthy();
  });

  test('nor when they arrive late', async () => {
    const late = deferred<MyListen[]>();
    mockData.myListens.mockReturnValueOnce(late.promise).mockResolvedValue([listen({ species: heard('Elf Owl') })]);
    await open();
    await signedInAs(BEN);
    await settle();
    expect(mockData.myListens.mock.calls.map(([id]) => id)).toEqual([ANA, BEN]);
    await act(async () => late.resolve([listen()]));
    expect(screen.queryByText('Cactus Wren')).toBeNull();
    expect(screen.getByText('Elf Owl')).toBeTruthy();
  });

  test('signing out ends in the offer to sign in', async () => {
    mockData.myListens.mockResolvedValue([listen()]);
    await open();
    await signedInAs(null);
    await settle();
    expect(screen.getByText(SIGN_IN)).toBeTruthy();
    expect(screen.queryByText('Cactus Wren')).toBeNull();
  });
});

describe('posting', () => {
  const draft = () => listen({ species: heard('Verdin', 'Elf Owl') });
  /** Opens the tab with one draft, then what is asked before it is posted. */
  async function ask(row = draft()) {
    mockData.myListens.mockResolvedValue([row]);
    const app = await open();
    await press(POST_ROW);
    return Object.assign(app, { row });
  }

  test('nothing is posted before the second, explicit tap, after what becomes public', async () => {
    const { row } = await ask();
    expect(title(ASK)).toBeTruthy();
    // The same words as in the Listen tab.
    expect(consentLines('not-kept')[0]).toBe('Post to the map? Your pin is rounded to about a block.');
    expect(consentLines('not-kept')).toEqual(expect.arrayContaining(consentLines(null)));
    for (const line of consentLines('not-kept')) expect(screen.getByText(line)).toBeTruthy();
    // Public with a Listen that was described on the portal.
    expect(screen.getByText(/habitat, canopy, water and disturbance are public too/)).toBeTruthy();
    expect(screen.getByText('Heard: Verdin, Elf Owl.')).toBeTruthy();
    expect(screen.getByText(/^Made on .*2026.*10:00/)).toBeTruthy();
    expect(mockData.publishListen).not.toHaveBeenCalled();
    mockData.myListens.mockResolvedValue([{ ...row, published: true }]);
    await press(POST);
    expect(mockData.publishListen.mock.calls).toEqual([[row.id]]);
    expect(title('Posted')).toBeTruthy();
    expect(screen.getByText(/this Listen may not show on the map/)).toBeTruthy();
    // It is read again, for what the server made of it.
    expect(mockData.myListens).toHaveBeenCalledTimes(2);
    await press('Done');
    expect(screen.queryByText('Posted')).toBeNull();
    expect(screen.getByText(POSTED)).toBeTruthy();
    expect(screen.queryByRole('button', { name: POST_ROW })).toBeNull();
  });

  test('it says that how exact the position was is not known', async () => {
    await ask();
    expect(screen.getByText(/did not keep how exact the location was.*rough.*pin can be off by more/)).toBeTruthy();
  });

  test('one that is likely to be kept off the map says so first', async () => {
    await ask(listen({ range_status: 'quarantined' }));
    expect(screen.getByText('Its clearest sound is unusual for this area, so it may be kept off the map.')).toBeTruthy();
  });

  test('as in the Listen tab, the note is asked for after the post, and not waited for', async () => {
    mockData.fetchInsight.mockReturnValue(new Promise(() => {}));
    const { row } = await ask();
    expect(mockData.fetchInsight).not.toHaveBeenCalled();
    await press(POST);
    expect(title('Posted')).toBeTruthy();
    expect(mockData.fetchInsight.mock.calls).toEqual([[row.id]]);
  });

  test('it can be kept private', async () => {
    await ask();
    await press('Keep it private');
    expect(screen.queryByText(ASK)).toBeNull();
    expect(screen.getByText(PRIVATE)).toBeTruthy();
    expect(mockData.publishListen).not.toHaveBeenCalled();
  });

  test('a second tap meant for the button before does not post', async () => {
    mockData.myListens.mockResolvedValue([draft()]);
    await open();
    await fireEvent.press(button(POST_ROW));
    await fireEvent.press(button(POST));
    await settle();
    expect(mockData.publishListen).not.toHaveBeenCalled();
    await press(POST);
    expect(mockData.publishListen).toHaveBeenCalledTimes(1);
  });

  test('two taps post once, and it cannot be left meanwhile', async () => {
    const slow = deferred<void>();
    mockData.publishListen.mockReturnValue(slow.promise);
    await ask();
    await settle(600);
    const post = button(POST);
    await act(async () => {
      // Both before any re-render, so only a guard set at once can stop the second.
      post.props.onClick({ stopPropagation: () => {}, persist: () => {} });
      post.props.onClick({ stopPropagation: () => {}, persist: () => {} });
    });
    await settle();
    await press('Posting…');
    await press('Keep it private');
    expect(title(ASK)).toBeTruthy();
    expect(mockData.publishListen).toHaveBeenCalledTimes(1);
    await act(async () => slow.resolve());
    expect(title('Posted')).toBeTruthy();
  });

  test('a read that began before the post does not undo it', async () => {
    const { row } = await ask();
    const early = deferred<MyListen[]>();
    mockData.myListens.mockReturnValueOnce(early.promise).mockReturnValue(new Promise(() => {}));
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await press(POST);
    await act(async () => early.resolve([row]));
    await press('Done');
    expect(screen.getByText(POSTED)).toBeTruthy();
    expect(screen.queryByText(PRIVATE)).toBeNull();
  });

  test('no answer, and none after: it may be public, and is not called private', async () => {
    mockData.publishListen.mockRejectedValue(new ListenError('no-answer', 'slow'));
    await ask();
    mockData.myListens.mockRejectedValue(new ReadError('unreachable'));
    await press(POST);
    // The other alert is the list's own, behind the question.
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(screen.getByText('We could not confirm the post, so it may be on the map. Post again to be sure.')).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(expect.stringContaining('We could not confirm the post'));
    expect(screen.queryByRole('button', { name: 'Keep it private' })).toBeNull();
    expect(mockData.fetchInsight).not.toHaveBeenCalled();
    await press('Close');
    expect(screen.getByText('The last try to post it got no answer, so it may be public. Post it again to be sure.')).toBeTruthy();
    expect(screen.queryByText(PRIVATE)).toBeNull();
    // Posting again is safe.
    mockData.publishListen.mockResolvedValue(undefined);
    await press(POST_ROW);
    expect(screen.queryByRole('button', { name: 'Keep it private' })).toBeNull();
    await press(POST);
    expect(title('Posted')).toBeTruthy();
  });

  test('no answer, but the list then has it as posted: it is posted, and its note is asked for', async () => {
    mockData.publishListen.mockRejectedValue(new ListenError('no-answer', 'slow'));
    const { row } = await ask();
    mockData.myListens.mockResolvedValue([{ ...row, published: true }]);
    await press(POST);
    expect(title('Posted')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockData.fetchInsight.mock.calls).toEqual([[row.id]]);
    await leaveAndComeBack();
    expect(mockData.fetchInsight).toHaveBeenCalledTimes(1);
  });

  test('found posted before its own answer is lost: it stays posted, and its note is asked for once', async () => {
    let lose: (error: Error) => void = () => {};
    const news: unknown[] = [];
    const stop = onPostNews('journal', (...one) => news.push(one));
    mockData.publishListen.mockReturnValue(new Promise((_yes, no) => (lose = no)));
    const { row } = await ask();
    await press(POST);
    mockData.myListens.mockResolvedValueOnce([{ ...row, published: true }]).mockRejectedValue(new ReadError('unreachable'));
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await settle();
    expect(mockData.fetchInsight.mock.calls).toEqual([[row.id]]);
    await act(async () => lose(new ListenError('no-answer', 'slow')));
    await settle();
    expect(title('Posted')).toBeTruthy();
    // The Listen tab is not told that it is unsure after all.
    expect(news).toEqual([[row.id, 'posted']]);
    expect(mockData.fetchInsight).toHaveBeenCalledTimes(1);
    stop();
  });

  test('found posted before its own answer comes: its note is not asked for twice', async () => {
    const slow = deferred<void>();
    mockData.publishListen.mockReturnValue(slow.promise);
    const { row } = await ask();
    await press(POST);
    mockData.myListens.mockResolvedValue([{ ...row, published: true }]);
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await settle();
    await act(async () => slow.resolve());
    await settle();
    expect(mockData.fetchInsight.mock.calls).toEqual([[row.id]]);
  });

  test('after no answer, a retry that cannot check the sign-in still says that it may be public', async () => {
    mockData.publishListen.mockRejectedValue(new ListenError('no-answer', 'slow'));
    await ask();
    mockData.myListens.mockRejectedValue(new ReadError('unreachable'));
    await press(POST);
    mockAuth.getSession.mockResolvedValue(unreadable);
    await press(POST);
    expect(screen.getByText(/^We could not check your sign-in\..*An earlier try to post this got no answer, so it may be on the map\.$/)).toBeTruthy();
  });

  test('no answer, and the list still has it as private: it says exactly that', async () => {
    mockData.publishListen.mockRejectedValue(new ListenError('no-answer', 'slow'));
    await ask();
    await press(POST);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The post got no answer. When Magora checked after that, this Listen was still private. Check your connection, then try again.',
    );
    await press('Keep it private');
    expect(
      screen.getByText('Private when Magora last checked. The last try to post it got no answer.'),
    ).toBeTruthy();
    expect(button(POST_ROW)).toBeTruthy();
  });

  test('already posted elsewhere, found while it is asked: it cannot be posted again', async () => {
    const { row } = await ask();
    mockData.myListens.mockResolvedValue([{ ...row, published: true }]);
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await settle();
    expect(title('Posted')).toBeTruthy();
    expect(screen.queryByRole('button', { name: POST })).toBeNull();
    expect(mockData.publishListen).not.toHaveBeenCalled();
  });

  test('deleted elsewhere: it is gone, and nothing was posted', async () => {
    mockData.publishListen.mockRejectedValue(new ListenError('not-found', 'gone'));
    await ask();
    mockData.myListens.mockReturnValue(new Promise(() => {}));
    await press(POST);
    expect(title('This Listen is gone')).toBeTruthy();
    // Not whether it was ever public, which is not known.
    expect(screen.getByText('It is no longer in your account. It may have been deleted somewhere else.')).toBeTruthy();
    await press('Done');
    expect(screen.queryByText('Verdin and 1 other')).toBeNull();
    expect(mockData.fetchInsight).not.toHaveBeenCalled();
  });

  test('a session that cannot be read sends nothing, and does not say signed out', async () => {
    await ask();
    mockAuth.getSession.mockResolvedValueOnce(unreadable);
    await press(POST);
    expect(screen.getByRole('alert')).toHaveTextContent(/^We could not check your sign-in\./);
    expect(mockData.publishListen).not.toHaveBeenCalled();
    await press(POST);
    expect(mockData.publishListen).toHaveBeenCalledTimes(1);
    expect(title('Posted')).toBeTruthy();
  });

  test('a session that ended offers sign-in, which is not consent to post', async () => {
    mockData.publishListen.mockRejectedValue(new ListenError('signed-out', 'signed out'));
    const app = await ask();
    await press(POST);
    expect(screen.getByRole('alert')).toHaveTextContent(/signed out/);
    await press('Sign in');
    expect(app.getPathname()).toBe('/sign-in');
    expect(app.getSearchParams()).toEqual({ next: '/journal' });
    expect(screen.queryByText(ASK)).toBeNull();
    expect(mockData.publishListen).toHaveBeenCalledTimes(1);
  });

  test('another account signed in, not yet told: nothing is sent for it', async () => {
    await ask();
    mockAuth.session = { user: { id: BEN } };
    await press(POST);
    expect(mockData.publishListen).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/belongs to another account/);
    expect(button('Sign in')).toBeTruthy();
  });

  test.each([
    ['another account', () => ({ data: { session: { user: { id: BEN } } }, error: null }), /belongs to another account/],
    ['a session that cannot be read', () => unreadable, /^We could not check your sign-in\./],
  ])('%s, just as it is sent: not found does not mean gone', async (_who, session, message) => {
    await ask();
    mockData.publishListen.mockImplementation(async () => {
      mockAuth.getSession.mockImplementation(async () => session());
      throw new ListenError('not-found', 'not yours');
    });
    await press(POST);
    expect(screen.queryByText('This Listen is gone')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByText('Verdin and 1 other')).toBeTruthy();
  });

  test('a second tap meant to post does not close what came of it', async () => {
    await ask();
    await press(POST);
    await fireEvent.press(button('Done'));
    expect(title('Posted')).toBeTruthy();
    await press('Done');
    expect(screen.queryByText('Posted')).toBeNull();
  });

  test('another account that signs in closes the question, also for when the first returns', async () => {
    await ask();
    await signedInAs(BEN);
    expect(screen.queryByText(ASK)).toBeNull();
    await signedInAs(ANA);
    await settle();
    expect(screen.queryByText(ASK)).toBeNull();
    expect(mockData.publishListen).not.toHaveBeenCalled();
  });

  test('a post that ends after another account signed in says nothing to it', async () => {
    const slow = deferred<void>();
    mockData.publishListen.mockReturnValue(slow.promise);
    await ask();
    await press(POST);
    mockData.myListens.mockResolvedValue([listen({ species: heard('Elf Owl') })]);
    await signedInAs(BEN);
    await settle();
    await act(async () => slow.resolve());
    await settle();
    expect(screen.queryByText('Posted')).toBeNull();
    expect(screen.queryByText('Verdin and 1 other')).toBeNull();
    expect(screen.getByText(PRIVATE)).toBeTruthy();
  });

  test('leaving the tab closes the question', async () => {
    await ask();
    await leaveAndComeBack();
    expect(screen.queryByText(ASK)).toBeNull();
  });

  test('while it is being posted, a row left behind says so and offers nothing', async () => {
    const slow = deferred<void>();
    mockData.publishListen.mockReturnValue(slow.promise);
    await ask();
    await press(POST);
    await leaveAndComeBack();
    expect(screen.getByText('Posting…')).toBeTruthy();
    expect(screen.queryByText(PRIVATE)).toBeNull();
    expect(screen.queryByRole('button', { name: POST_ROW })).toBeNull();
    await act(async () => slow.resolve());
    expect(screen.queryByText('Posting…')).toBeNull();
  });

  test('while one is being posted, another cannot be asked about, and can be after', async () => {
    const slow = deferred<void>();
    mockData.publishListen.mockReturnValue(slow.promise);
    mockData.myListens.mockResolvedValue([listen(), listen({ species: heard('Elf Owl') })]);
    await open();
    await press(/^Post Cactus Wren/);
    await press(POST);
    await leaveAndComeBack();
    expect(button(/^Post Elf Owl/).props['aria-disabled'] ?? button(/^Post Elf Owl/).props.accessibilityState?.disabled).toBe(true);
    await press(/^Post Elf Owl/);
    expect(screen.queryByText(ASK)).toBeNull();
    await act(async () => slow.resolve());
    await settle();
    await press(/^Post Elf Owl/);
    expect(title(ASK)).toBeTruthy();
    await press('Keep it private');
    expect(screen.queryByText(ASK)).toBeNull();
  });

  test('found posted before its own answer comes: it can be closed', async () => {
    mockData.publishListen.mockReturnValue(new Promise(() => {}));
    const { row } = await ask();
    await press(POST);
    mockData.myListens.mockResolvedValue([{ ...row, published: true }]);
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await settle();
    expect(title('Posted')).toBeTruthy();
    await press('Done');
    expect(screen.queryByText('Posted')).toBeNull();
  });

  test('a read begun before the post that ends at the same moment does not undo it', async () => {
    const { row } = await ask();
    const early = deferred<MyListen[]>();
    const slow = deferred<void>();
    mockData.myListens.mockReturnValueOnce(early.promise).mockReturnValue(new Promise(() => {}));
    mockData.publishListen.mockReturnValue(slow.promise);
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await press(POST);
    await act(async () => {
      slow.resolve();
      // Later than the post's own answer, but before React has rendered it.
      for (let i = 0; i < 10; i++) await Promise.resolve();
      early.resolve([row]);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    await press('Done');
    expect(screen.getByText(POSTED)).toBeTruthy();
  });

  test('gone after a post with no answer: it does not say that it was never posted', async () => {
    mockData.publishListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow')).mockRejectedValue(new ListenError('not-found', 'gone'));
    await ask();
    mockData.myListens.mockRejectedValue(new ReadError('unreachable'));
    await press(POST);
    await press(POST);
    expect(title('This Listen is gone')).toBeTruthy();
    expect(screen.getByText('It is no longer in your account. It may have been deleted somewhere else.')).toBeTruthy();
    expect(screen.queryByText(/not posted/)).toBeNull();
  });

  test.each([
    ['posted', 'posted', POSTED],
    ['no answer', 'maybe-posted', 'The last try to post it got no answer, so it may be public. Post it again to be sure.'],
  ] as const)('a post from the Listen tab that ends while this is open: %s', async (_name, news, line) => {
    const row = draft();
    mockData.myListens.mockResolvedValue([row]);
    await open();
    expect(screen.getByText(PRIVATE)).toBeTruthy();
    // Even when it cannot be read again.
    mockData.myListens.mockRejectedValue(new ReadError('unreachable'));
    await act(async () => tellPostNews('listen', row.id, news));
    await settle();
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(PRIVATE)).toBeNull();
    expect(mockData.myListens).toHaveBeenCalledTimes(2);
  });

  test('the Listen tab is told what became of a post, and of one posted elsewhere', async () => {
    const news: unknown[] = [];
    const stop = onPostNews('journal', (...one) => news.push(one));
    mockData.publishListen.mockRejectedValueOnce(new ListenError('no-answer', 'slow'));
    const { row } = await ask();
    await press(POST);
    expect(news).toEqual([[row.id, 'maybe-posted']]);
    await press(POST);
    expect(news.at(-1)).toEqual([row.id, 'posted']);
    news.length = 0;
    mockData.myListens.mockResolvedValue([listen({ id: 'elsewhere', published: true }), listen()]);
    await leaveAndComeBack();
    expect(news).toEqual([['elsewhere', 'posted']]);
    stop();
  });
});

describe('discarding', () => {
  const mine = () => listen({ species: heard('Verdin', 'Elf Owl') });
  const NAME = 'Verdin and 1 other';
  const GONE = 'This Listen is deleted from your account.';
  const IS_POSTED = 'This Listen is posted, so it was not discarded.';
  const UNKNOWN =
    'We could not confirm that it was discarded. Check your connection and that you are signed in, then try again.';
  const STILL_THERE =
    'We could not confirm that it was discarded. When Magora last checked, it was still in your account. Try again.';
  const NOT_DISCARDED = 'It was not discarded. Try again.';
  const offline = () => new TypeError('Network request failed');
  const refused = () => Object.assign(new Error('refused'), { code: '42501' });
  const front = async () => {
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await settle();
  };
  /** Opens the tab with one private Listen, then what is asked before it is discarded. */
  async function ask(row = mine()) {
    mockData.myListens.mockResolvedValue([row]);
    const app = await open();
    await press(DISCARD_ROW);
    return Object.assign(app, { row });
  }
  /** Everything told to the Listen tab. */
  const heardNews = () => {
    const news: unknown[] = [];
    return { news, stop: onPostNews('journal', (...one) => news.push(one)) };
  };

  test('nothing is deleted before the second, explicit tap, after what it means', async () => {
    const { news, stop } = heardNews();
    const { row } = await ask();
    expect(title(ASK_DISCARD)).toBeTruthy();
    const sheet = within(screen.getByTestId('sheet text'));
    expect(sheet.getByText(NAME)).toBeTruthy();
    expect(sheet.getByText(/^Made on .*2026.*10:00/)).toBeTruthy();
    expect(sheet.queryByText(/^Heard:/)).toBeNull();
    expect(
      sheet.getByText(
        'This deletes the Listen from your account. It cannot be undone. The app cannot delete its recording, which may still be on the server.',
      ),
    ).toBeTruthy();
    expect(mockData.discardPrivate).not.toHaveBeenCalled();
    // Keeping it is the main button, not discarding it.
    const fill = (name: string) => StyleSheet.flatten(button(name).props.style).backgroundColor;
    expect(fill('Keep it')).toBeTruthy();
    expect(fill(DISCARD)).toBeUndefined();
    mockData.myListens.mockResolvedValue([]);
    await press(DISCARD);
    expect(mockData.discardPrivate.mock.calls).toEqual([[ANA, row.id]]);
    expect(title('Discarded')).toBeTruthy();
    expect(screen.getByText(GONE)).toBeTruthy();
    expect(announce).toHaveBeenLastCalledWith(expect.stringContaining(GONE));
    expect(news).toEqual([[row.id, 'deleted']]);
    // It answered, so there is nothing to look up.
    expect(mockData.myListen).not.toHaveBeenCalled();
    expect(mockData.publishListen).not.toHaveBeenCalled();
    await press('Done');
    expect(screen.queryByText('Discarded')).toBeNull();
    expect(screen.queryByText(NAME)).toBeNull();
    expect(screen.getByText(EMPTY)).toBeTruthy();
    stop();
  });

  test('it can be kept', async () => {
    await ask();
    await press('Keep it');
    expect(screen.queryByText(ASK_DISCARD)).toBeNull();
    expect(screen.getByText(PRIVATE)).toBeTruthy();
    expect(mockData.discardPrivate).not.toHaveBeenCalled();
  });

  test('a second tap meant for the button before does not delete', async () => {
    mockData.myListens.mockResolvedValue([mine()]);
    await open();
    await fireEvent.press(button(DISCARD_ROW));
    await fireEvent.press(button(DISCARD));
    await settle();
    expect(mockData.discardPrivate).not.toHaveBeenCalled();
    await press(DISCARD);
    expect(mockData.discardPrivate).toHaveBeenCalledTimes(1);
  });

  test('two taps delete once, and it cannot be left meanwhile', async () => {
    const slow = deferred<void>();
    mockData.discardPrivate.mockReturnValue(slow.promise);
    await ask();
    await settle(600);
    const discard = button(DISCARD);
    await act(async () => {
      discard.props.onClick({ stopPropagation: () => {}, persist: () => {} });
      discard.props.onClick({ stopPropagation: () => {}, persist: () => {} });
    });
    await settle();
    await press('Discarding…');
    await press('Keep it');
    expect(title(ASK_DISCARD)).toBeTruthy();
    expect(mockData.discardPrivate).toHaveBeenCalledTimes(1);
    mockData.myListens.mockResolvedValue([]);
    await act(async () => slow.resolve());
    expect(title('Discarded')).toBeTruthy();
  });

  describe('what came of it', () => {
    test.each([
      ['signed out', () => ({ data: { session: null }, error: null }), /^You are signed out\./, true],
      ['another account', () => ({ data: { session: { user: { id: BEN } } }, error: null }), /belongs to another account/, true],
      ['a session that cannot be read', () => unreadable, /^We could not check your sign-in\./, false],
    ])('before it is sent, %s: nothing is sent', async (_who, session, message, canSignIn) => {
      await ask();
      mockAuth.getSession.mockImplementation(async () => session());
      await press(DISCARD);
      expect(screen.getByRole('alert')).toHaveTextContent(message);
      expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(message));
      expect(mockData.discardPrivate).not.toHaveBeenCalled();
      expect(mockData.myListen).not.toHaveBeenCalled();
      expect(screen.queryAllByRole('button', { name: 'Sign in' })).toHaveLength(canSignIn ? 1 : 0);
      await press('Keep it');
      expect(screen.getByText(NAME)).toBeTruthy();
    });

    test('a session that ended just before it was sent offers sign-in, which deletes nothing', async () => {
      mockData.discardPrivate.mockRejectedValue(new ListenError('signed-out', 'signed out'));
      const app = await ask();
      await press(DISCARD);
      expect(screen.getByRole('alert')).toHaveTextContent(/^You are signed out\./);
      expect(mockData.myListen).not.toHaveBeenCalled();
      await press('Sign in');
      expect(app.getPathname()).toBe('/sign-in');
      expect(app.getSearchParams()).toEqual({ next: '/journal' });
      expect(screen.queryByText(ASK_DISCARD)).toBeNull();
      expect(mockData.discardPrivate).toHaveBeenCalledTimes(1);
    });

    const failures: [string, () => Error][] = [
      ['not-found', () => new ListenError('not-found', 'none')],
      ['no-answer', () => new ListenError('no-answer', 'slow')],
      ['a network error', offline],
      ['a refusal', refused],
    ];

    test.each(failures)('%s, and it is no longer there: discarded', async (_name, error) => {
      const { news, stop } = heardNews();
      mockData.discardPrivate.mockRejectedValue(error());
      const { row } = await ask();
      mockData.myListens.mockReturnValue(new Promise(() => {}));
      await press(DISCARD);
      expect(mockData.myListen).toHaveBeenCalledWith(ANA, row.id);
      expect(title('Discarded')).toBeTruthy();
      expect(news).toEqual([[row.id, 'deleted']]);
      await press('Done');
      expect(screen.queryByText(NAME)).toBeNull();
      stop();
    });

    test.each(failures)('%s, and it is posted: it says so, and the row does too', async (_name, error) => {
      const { news, stop } = heardNews();
      mockData.discardPrivate.mockRejectedValue(error());
      const { row } = await ask();
      mockData.myListen.mockResolvedValue({ ...row, published: true });
      // Even when the list cannot be read again.
      mockData.myListens.mockRejectedValue(new ReadError('unreachable'));
      await press(DISCARD);
      expect(screen.getByText(IS_POSTED)).toBeTruthy();
      expect(screen.queryByText('Discarded')).toBeNull();
      expect(screen.queryByRole('button', { name: DISCARD })).toBeNull();
      expect(announce).toHaveBeenCalledWith(expect.stringContaining(IS_POSTED));
      expect(news).toEqual([[row.id, 'posted']]);
      await press('Done');
      expect(screen.getByText(POSTED)).toBeTruthy();
      expect(screen.queryByRole('button', { name: DISCARD_ROW })).toBeNull();
      stop();
    });

    test.each(failures)('%s, and it is still private: it was not, or may yet be, discarded', async (name, error) => {
      const { news, stop } = heardNews();
      mockData.discardPrivate.mockRejectedValueOnce(error());
      const { row } = await ask();
      mockData.myListen.mockResolvedValue(row);
      await press(DISCARD);
      const message = name === 'not-found' ? NOT_DISCARDED : STILL_THERE;
      expect(screen.getByRole('alert')).toHaveTextContent(message);
      expect(announce).toHaveBeenLastCalledWith(message);
      expect(screen.queryByText('Discarded')).toBeNull();
      expect(news).toEqual([]);
      // Trying again works from here.
      await press(DISCARD);
      expect(mockData.discardPrivate).toHaveBeenCalledTimes(2);
      expect(title('Discarded')).toBeTruthy();
      stop();
    });

    test.each(failures)('%s, and nothing can be learnt: it says that, and the row stays', async (_name, error) => {
      const { news, stop } = heardNews();
      mockData.discardPrivate.mockRejectedValue(error());
      await ask();
      mockData.myListen.mockRejectedValue(new ReadError('unreachable'));
      await press(DISCARD);
      expect(screen.getByRole('alert')).toHaveTextContent(UNKNOWN);
      expect(announce).toHaveBeenLastCalledWith(UNKNOWN);
      expect(screen.queryByText('Discarded')).toBeNull();
      await press('Close');
      expect(screen.getByText(NAME)).toBeTruthy();
      expect(button(DISCARD_ROW)).toBeTruthy();
      expect(news).toEqual([]);
      stop();
    });

    test('a retry that cannot check the sign-in does not forget that the first may have worked', async () => {
      mockData.discardPrivate.mockRejectedValue(new ListenError('no-answer', 'slow'));
      await ask();
      mockData.myListen.mockRejectedValue(new ReadError('unreachable'));
      await press(DISCARD);
      mockAuth.getSession.mockResolvedValue(unreadable);
      await press(DISCARD);
      expect(screen.getByRole('alert')).toHaveTextContent(/^We could not check your sign-in\./);
      expect(screen.queryByRole('button', { name: 'Keep it' })).toBeNull();
      expect(button('Close')).toBeTruthy();
    });

    test('found posted after a post from here that got no answer: its note is asked for', async () => {
      mockData.publishListen.mockRejectedValue(new ListenError('no-answer', 'slow'));
      const row = mine();
      mockData.myListens.mockResolvedValueOnce([row]).mockRejectedValue(new ReadError('unreachable'));
      await open();
      await press(POST_ROW);
      await press(POST);
      await press('Close');
      mockData.discardPrivate.mockRejectedValue(new ListenError('not-found', 'none'));
      mockData.myListen.mockResolvedValue({ ...row, published: true });
      await press(DISCARD_ROW);
      await press(DISCARD);
      expect(screen.getByText(IS_POSTED)).toBeTruthy();
      expect(mockData.fetchInsight.mock.calls).toEqual([[row.id]]);
    });
  });

  test('a read begun before the delete does not bring the row back', async () => {
    const { row } = await ask();
    const early = deferred<MyListen[]>();
    const slow = deferred<void>();
    mockData.discardPrivate.mockReturnValue(slow.promise);
    mockData.myListens.mockReturnValueOnce(early.promise).mockReturnValue(new Promise(() => {}));
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await press(DISCARD);
    await act(async () => {
      slow.resolve();
      // Later than the delete's own answer, but before React has rendered it.
      for (let i = 0; i < 10; i++) await Promise.resolve();
      early.resolve([row]);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    await press('Done');
    expect(screen.queryByText(NAME)).toBeNull();
  });

  test('a read begun after it is trusted, also when the row is there again', async () => {
    const { row } = await ask();
    mockData.myListens.mockResolvedValue([]);
    await press(DISCARD);
    await press('Done');
    mockData.myListens.mockResolvedValue([row]);
    await leaveAndComeBack();
    expect(screen.getByText(NAME)).toBeTruthy();
  });

  test('made again by a send from the Listen tab: the open answer does not go on saying that it is deleted', async () => {
    const { row } = await ask();
    // The read that follows the delete has it.
    mockData.discardPrivate.mockResolvedValue(undefined);
    await press(DISCARD);
    expect(screen.queryByText('Discarded')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(STILL_THERE);
    // The Listen tab then deletes it.
    mockData.myListens.mockResolvedValue([]);
    await act(async () => tellPostNews('listen', row.id, 'deleted'));
    await settle();
    expect(title('Discarded')).toBeTruthy();
  });

  test('a post and a discard never run together', async () => {
    const owl = listen({ species: heard('Elf Owl') });
    const wren = listen();
    mockData.myListens.mockResolvedValue([wren, owl]);
    await open();
    const slow = deferred<void>();
    mockData.discardPrivate.mockReturnValue(slow.promise);
    await press(/^Discard Cactus Wren/);
    await press(DISCARD);
    await leaveAndComeBack();
    // Its row says so, and offers nothing.
    expect(screen.getByText('Discarding…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Cactus Wren/ })).toBeNull();
    for (const name of [/^Post Elf Owl/, /^Discard Elf Owl/]) {
      expect(button(name)).toBeDisabled();
      await press(name);
      expect(screen.queryByText(ASK)).toBeNull();
      expect(screen.queryByText(ASK_DISCARD)).toBeNull();
    }
    mockData.myListens.mockResolvedValue([owl]);
    await act(async () => slow.resolve());
    await settle();

    const post = deferred<void>();
    mockData.publishListen.mockReturnValue(post.promise);
    mockData.myListens.mockResolvedValue([wren, owl]);
    await leaveAndComeBack();
    await press(/^Post Elf Owl/);
    await press(POST);
    await leaveAndComeBack();
    expect(screen.getByText('Posting…')).toBeTruthy();
    await press(/^Discard Cactus Wren/);
    expect(screen.queryByText(ASK_DISCARD)).toBeNull();
    expect(mockData.discardPrivate).toHaveBeenCalledTimes(1);
    await act(async () => post.resolve());
    await settle();
    await press(/^Discard Cactus Wren/);
    expect(title(ASK_DISCARD)).toBeTruthy();
  });

  test('leaving the tab during a discard, which then fails: the row is there, and can be discarded', async () => {
    const slow = deferred<void>();
    mockData.discardPrivate.mockReturnValueOnce(slow.promise);
    const { row } = await ask();
    mockData.myListen.mockResolvedValue(row);
    await press(DISCARD);
    await leaveAndComeBack();
    expect(screen.queryByText(ASK_DISCARD)).toBeNull();
    expect(screen.getByText('Discarding…')).toBeTruthy();
    await act(async () => slow.reject(new ListenError('no-answer', 'slow')));
    await settle();
    expect(screen.queryByText('Discarding…')).toBeNull();
    expect(screen.queryByText('Discarded')).toBeNull();
    expect(screen.getByText(PRIVATE)).toBeTruthy();
    await press(DISCARD_ROW);
    await press(DISCARD);
    expect(title('Discarded')).toBeTruthy();
  });

  test('leaving the tab during a discard, which then works: the row goes', async () => {
    const slow = deferred<void>();
    mockData.discardPrivate.mockReturnValueOnce(slow.promise);
    await ask();
    await press(DISCARD);
    await leaveAndComeBack();
    mockData.myListens.mockReturnValue(new Promise(() => {}));
    await act(async () => slow.resolve());
    await settle();
    expect(screen.queryByText(NAME)).toBeNull();
    expect(screen.queryByText('Discarded')).toBeNull();
  });

  describe('an account that changes is never told "Discarded"', () => {
    test('before the delete is sent', async () => {
      await ask();
      await signedInAs(BEN);
      expect(screen.queryByText(ASK_DISCARD)).toBeNull();
      await signedInAs(ANA);
      await settle();
      expect(screen.queryByText(ASK_DISCARD)).toBeNull();
      expect(mockData.discardPrivate).not.toHaveBeenCalled();
    });

    test('while the sign-in is checked, before the app is told', async () => {
      await ask();
      mockAuth.session = { user: { id: BEN } };
      await press(DISCARD);
      expect(mockData.discardPrivate).not.toHaveBeenCalled();
      expect(screen.queryByText('Discarded')).toBeNull();
    });

    test('during it, and it fails: the row is there when the first account returns', async () => {
      const { news, stop } = heardNews();
      const slow = deferred<void>();
      mockData.discardPrivate.mockReturnValue(slow.promise);
      const { row } = await ask();
      await press(DISCARD);
      mockData.myListens.mockResolvedValue([listen({ species: heard('Gambel\'s Quail') })]);
      await signedInAs(BEN);
      await settle();
      // To the other account, the server says that there is no such row.
      await act(async () => slow.reject(new ListenError('not-found', 'none')));
      await settle();
      expect(screen.queryByText('Discarded')).toBeNull();
      expect(screen.getByText("Gambel's Quail")).toBeTruthy();
      expect(news).toEqual([]);
      mockData.myListens.mockResolvedValue([row]);
      await signedInAs(ANA);
      await settle();
      expect(screen.getByText(NAME)).toBeTruthy();
      expect(button(DISCARD_ROW)).toBeTruthy();
      stop();
    });

    test('during it, and it works: the other account is told nothing, and the row stays gone', async () => {
      const slow = deferred<void>();
      mockData.discardPrivate.mockReturnValue(slow.promise);
      const { row } = await ask();
      await press(DISCARD);
      mockData.myListens.mockResolvedValue([listen({ species: heard('Elf Owl') })]);
      await signedInAs(BEN);
      await settle();
      const early = deferred<MyListen[]>();
      mockData.myListens.mockReturnValueOnce(early.promise).mockResolvedValue([]);
      announce.mockClear();
      // The first returns, and reads its list just before the delete ends.
      await signedInAs(ANA);
      await settle();
      await act(async () => slow.resolve());
      await act(async () => early.resolve([row]));
      await settle();
      expect(screen.queryByText('Discarded')).toBeNull();
      expect(screen.queryByText(NAME)).toBeNull();
      expect(announce).not.toHaveBeenCalledWith(expect.stringMatching(/deleted|Discarded/));
    });

    test.each([
      ['another account', { data: { session: { user: { id: BEN } } }, error: null }],
      ['no one', { data: { session: null }, error: null }],
      ['a session that cannot be read', unreadable],
    ])('during myListen: %s', async (_who, session) => {
      const { news, stop } = heardNews();
      mockData.discardPrivate.mockRejectedValue(new ListenError('not-found', 'none'));
      await ask();
      mockData.myListen.mockImplementation(async () => {
        mockAuth.getSession.mockResolvedValue(session);
        return null;
      });
      await press(DISCARD);
      expect(mockData.myListen).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Discarded')).toBeNull();
      expect(screen.getByRole('alert')).toHaveTextContent(UNKNOWN);
      expect(news).toEqual([]);
      await press('Close');
      expect(screen.getByText(NAME)).toBeTruthy();
      stop();
    });

    test('during the delete, and back during myListen: its empty answer was not for the first', async () => {
      mockData.discardPrivate.mockImplementation(async () => {
        mockAuth.session = { user: { id: BEN } };
        throw new ListenError('not-found', 'none');
      });
      await ask();
      mockData.myListen.mockImplementation(async () => {
        mockAuth.session = { user: { id: ANA } };
        return null;
      });
      await press(DISCARD);
      expect(screen.queryByText('Discarded')).toBeNull();
      expect(screen.getByRole('alert')).toHaveTextContent(UNKNOWN);
    });
  });

  describe('changed in the Listen tab while it is asked here', () => {
    test('discarded there: it is discarded', async () => {
      const { row } = await ask();
      mockData.myListens.mockReturnValue(new Promise(() => {}));
      await act(async () => tellPostNews('listen', row.id, 'deleted'));
      await settle();
      expect(title('Discarded')).toBeTruthy();
      await press('Done');
      expect(screen.queryByText(NAME)).toBeNull();
      expect(mockData.discardPrivate).not.toHaveBeenCalled();
    });

    test('discarded there while it is asked whether to post it: it is gone', async () => {
      const row = mine();
      mockData.myListens.mockResolvedValue([row]);
      await open();
      await press(POST_ROW);
      await act(async () => tellPostNews('listen', row.id, 'deleted'));
      await settle();
      expect(title('This Listen is gone')).toBeTruthy();
      expect(screen.queryByRole('button', { name: POST })).toBeNull();
    });

    test('posted there: it is not discarded', async () => {
      const { row } = await ask();
      await act(async () => tellPostNews('listen', row.id, 'posted'));
      await settle();
      expect(screen.getByText(IS_POSTED)).toBeTruthy();
      expect(screen.queryByRole('button', { name: DISCARD })).toBeNull();
      expect(mockData.discardPrivate).not.toHaveBeenCalled();
    });

    test('found posted by a read: it is not discarded', async () => {
      const { row } = await ask();
      mockData.myListens.mockResolvedValue([{ ...row, published: true }]);
      await front();
      expect(screen.getByText(IS_POSTED)).toBeTruthy();
    });

    test('found posted by a read while the discard runs: no post from here worked, so no note is asked for', async () => {
      mockData.discardPrivate.mockReturnValue(new Promise(() => {}));
      const { row } = await ask();
      await press(DISCARD);
      mockData.myListens.mockResolvedValue([{ ...row, published: true }]);
      await front();
      expect(screen.getByText(IS_POSTED)).toBeTruthy();
      expect(mockData.fetchInsight).not.toHaveBeenCalled();
    });

    test('posted there while the discard runs, which then can learn nothing: it stays posted', async () => {
      const slow = deferred<void>();
      mockData.discardPrivate.mockReturnValue(slow.promise);
      const { row } = await ask();
      await press(DISCARD);
      mockData.myListens.mockReturnValue(new Promise(() => {}));
      await act(async () => tellPostNews('listen', row.id, 'posted'));
      mockData.myListen.mockRejectedValue(new ReadError('unreachable'));
      await act(async () => slow.reject(offline()));
      await settle();
      expect(screen.getByText(IS_POSTED)).toBeTruthy();
      expect(screen.queryByText(UNKNOWN)).toBeNull();
    });

    test('late news of a post does not take back that it is discarded', async () => {
      const { row } = await ask();
      mockData.myListens.mockResolvedValue([]);
      await press(DISCARD);
      await act(async () => tellPostNews('listen', row.id, 'posted'));
      await settle();
      expect(title('Discarded')).toBeTruthy();
      expect(screen.queryByText(IS_POSTED)).toBeNull();
    });

    test('discarded there while no question is open: the row goes, and an older read does not bring it back', async () => {
      const row = mine();
      mockData.myListens.mockResolvedValue([row]);
      await open();
      const early = deferred<MyListen[]>();
      mockData.myListens.mockReturnValueOnce(early.promise).mockReturnValue(new Promise(() => {}));
      await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
      await act(async () => {
        tellPostNews('listen', row.id, 'deleted');
        early.resolve([row]);
      });
      await settle();
      expect(screen.queryByText(NAME)).toBeNull();
    });
  });
});

describe('with a screen reader', () => {
  /** All the text in what a ref holds. */
  const textIn = (node: unknown): string[] => {
    if (typeof node === 'string') return [node];
    if (Array.isArray(node)) return node.flatMap(textIn);
    return node && typeof node === 'object' && 'props' in node ? textIn((node.props as { children?: unknown }).children) : [];
  };
  const targets = () => focus.mock.calls.map(([element, event]) => [event, textIn(element)]);

  test('the focus goes to the question, to its answer, and back to the Listen', async () => {
    const row = listen();
    mockData.myListens.mockResolvedValue([row]);
    await open();
    await press(POST_ROW);
    await press('Keep it private');
    // Back to the button that opened it.
    expect(targets().at(-1)).toEqual(['focus', ['Post']]);
    await press(POST_ROW);
    mockData.myListens.mockResolvedValue([{ ...row, published: true }]);
    await press(POST);
    expect(targets().at(-1)).toEqual(['focus', ['Posted']]);
    expect(announce).toHaveBeenCalledWith(expect.stringContaining('this Listen may not show on the map'));
    await press('Done');
    // The button is gone, so to what it was for.
    expect(targets().at(-1)).toEqual(['focus', ['Cactus Wren', '2h ago', POSTED]]);
  });

  test('the focus goes to the question about a discard, then to its own button, or to the heading', async () => {
    const row = listen();
    mockData.myListens.mockResolvedValue([row]);
    await open();
    // First asked about posting it, so that its button is not the one to go back to.
    await press(POST_ROW);
    await press('Keep it private');
    await press(DISCARD_ROW);
    await press('Keep it');
    expect(targets().at(-1)).toEqual(['focus', ['Discard']]);
    await press(DISCARD_ROW);
    mockData.myListens.mockResolvedValue([]);
    await press(DISCARD);
    expect(targets().at(-1)).toEqual(['focus', ['Discarded']]);
    await press('Done');
    expect(targets().at(-1)).toEqual(['focus', ['Journal']]);
  });

  test('leaving the tab moves no focus', async () => {
    mockData.myListens.mockResolvedValue([listen()]);
    await open();
    await press(POST_ROW);
    focus.mockClear();
    await act(async () => router.navigate('/map'));
    await settle();
    expect(focus).not.toHaveBeenCalled();
  });

  test('a list being read again is not counted aloud until it is sure', async () => {
    mockData.myListens.mockResolvedValue([listen()]);
    await open();
    announce.mockClear();
    const slow = deferred<MyListen[]>();
    mockData.myListens.mockReturnValue(slow.promise);
    await leaveAndComeBack();
    expect(announce).not.toHaveBeenCalled();
    await act(async () => slow.resolve([listen(), listen()]));
    expect(announce.mock.calls).toEqual([['You have 2 Listens.']]);
  });

  test('a warning is in the part that scrolls, so that it cannot push the buttons away', async () => {
    mockData.publishListen.mockRejectedValue(new ListenError('no-answer', 'slow'));
    mockData.myListens.mockResolvedValue([listen()]);
    await open();
    await press(POST_ROW);
    await press(POST);
    const text = within(screen.getByTestId('sheet text'));
    expect(text.getByRole('alert')).toHaveTextContent(/The post got no answer/);
    expect(text.queryByRole('button')).toBeNull();
  });

  test('a list read under the question is not said over it', async () => {
    mockData.myListens.mockResolvedValue([listen()]);
    await open();
    await press(POST_ROW);
    announce.mockClear();
    await act(async () => appState.mock.calls.forEach(([, listener]) => listener('active')));
    await settle();
    expect(announce).not.toHaveBeenCalled();
  });

  test('on Android and the web, news is in live regions', async () => {
    const { OS } = Platform;
    Platform.OS = 'android';
    try {
      mockData.myListens.mockRejectedValue(new ReadError('refused'));
      await open();
      expect(screen.getByRole('alert').props.accessibilityLiveRegion).toBe('polite');
      expect(announce).not.toHaveBeenCalled();
    } finally {
      Platform.OS = OS;
    }
  });
});
