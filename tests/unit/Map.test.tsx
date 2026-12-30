// The Map screens with the reads and the native map replaced. The real reads run in
// tests/contract/map.contract.test.ts and the web list in tests/smoke/map.smoke.spec.ts.
// No test draws the native map.
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Platform, StyleSheet } from 'react-native';
import * as maps from 'react-native-maps';

import type { Node, PublicListen, PublicSession } from '../../src/data/map';
import { ReadError } from '../../src/data/read';
import { type BBox, type Region, WORLD } from '../../src/lib/geo';
import { levelAt, refuse, sheetHeights } from '../../src/map/MapSheet';
import { MapScreen } from '../../src/map/MapScreen';
import { ago } from '../../src/map/words';

const { MapScreen: WebScreen } = jest.requireActual<typeof import('../../src/map/MapScreen')>('../../src/map/MapScreen.web');
// From __mocks__/react-native-maps.tsx.
const { animateToRegion, getMapBoundaries, holdMap } = maps as unknown as Record<'animateToRegion' | 'getMapBoundaries' | 'holdMap', jest.Mock>;

const mockNodes = jest.fn();
const mockListens = jest.fn();
const mockSessions = jest.fn();
jest.mock('../../src/lib/supabase', () => ({ supabase: {} }));
jest.mock('../../src/data/map', () => ({
  ...jest.requireActual('../../src/data/map'),
  listedNodes: (...args: unknown[]) => mockNodes(...args),
  recentPublicListens: (...args: unknown[]) => mockListens(...args),
  recentPublicSessions: (...args: unknown[]) => mockSessions(...args),
}));

let mockHasKey: boolean | null = null;
jest.mock('expo-constants', () => {
  const actual = jest.requireActual('expo-constants');
  const get = (constants: Record<string, unknown>, name: string) =>
    name === 'expoConfig' && mockHasKey !== null ? { extra: { androidMapKey: mockHasKey } } : constants[name];
  return { ...actual, __esModule: true, default: new Proxy(actual.default, { get }) };
});

const node = (name: string, lat: number, lon: number, over: Partial<Node> = {}): Node => ({
  id: name,
  name,
  lat,
  lon,
  habitat_type: 'Desert',
  elevation_m: 3400,
  elevation_unit: 'ft',
  is_active: true,
  ...over,
});
const heard = (common_name: string, confidence = 0.8) => ({ common_name, scientific_name: common_name, confidence });
const listen = (id: string, lat: number, lon: number, species = [heard('Cactus Wren')]): PublicListen => ({
  id,
  lat,
  lon,
  species,
  detected_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  listener_handle: 'fieldtest',
});

const session = (id: string, lat: number, lon: number, over: Partial<PublicSession> = {}): PublicSession => ({
  id,
  lat,
  lon,
  species: [heard('Verdin')],
  started_at: new Date(Date.now() - 86_400_000).toISOString(),
  listener_handle: null,
  capture_count: 1,
  ...over,
});

const WASH = node('Cottonwood Wash', 29.248, -103.251);
const GULCH = node('Spruce Gulch post', 39.63, -105.59, { is_active: false });
const BIG_BEND: Region = { latitude: 29.25, longitude: -103.25, latitudeDelta: 1, longitudeDelta: 1 };

type Deferred = { box: BBox; signal: AbortSignal; resolve: (rows: PublicListen[]) => void; reject: (error: Error) => void };
/** Makes each Listens read wait for the test to answer it. */
function holdListens(): Deferred[] {
  const reads: Deferred[] = [];
  mockListens.mockImplementation(
    (box, _since, signal) => new Promise((resolve, reject) => reads.push({ box, signal, resolve, reject })),
  );
  return reads;
}

const tick = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));
const reported = (region: Region) => act(() => screen.getByTestId('map').props.onRegionChangeComplete(region));
/** Someone moves the map by hand. */
async function moveTo(region: Region) {
  await fireEvent(screen.getByTestId('map space'), 'touchStart');
  // Only Google's map sends the flag, but Apple's must not need it.
  const details = Platform.OS === 'android' ? { isGesture: true } : {};
  await act(() => screen.getByTestId('map').props.onRegionChangeStart(region, details));
  await reported(region);
  await fireEvent(screen.getByTestId('map space'), 'touchEnd');
}
/** A touch that moves nothing. */
async function tap() {
  await fireEvent(screen.getByTestId('map space'), 'touchStart');
  await fireEvent(screen.getByTestId('map space'), 'touchEnd');
  await tick(1_000);
}
const layout = (testID: string, height: number) =>
  act(() => screen.getByTestId(testID).props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } }));
const mapBottom = () => StyleSheet.flatten(screen.getByTestId('map space').props.style).bottom;
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

/** Opens a screen with room to lay the sheet out. */
async function open(Screen: () => React.JSX.Element = MapScreen) {
  const app = await renderRouter({ _layout: () => <Stack />, index: Screen, other: () => null, 'place/[id]': () => null }, { initialUrl: '/' });
  await tick();
  return app;
}

async function leaveAndReturn() {
  await act(async () => router.push('/other'));
  await act(async () => router.back());
  await tick();
}

beforeEach(() => {
  jest.useFakeTimers();
  animateToRegion.mockReset();
  getMapBoundaries.mockReset();
  holdMap(false);
  mockNodes.mockReset().mockResolvedValue([WASH, GULCH]);
  mockSessions.mockReset().mockResolvedValue([]);
  mockListens.mockReset().mockResolvedValue([listen('a', 29.25, -103.25)]);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the map', () => {
  test('opens on everything, and moves to show every pin', async () => {
    await open();
    expect(mockListens).toHaveBeenCalledTimes(1);
    expect(mockListens.mock.calls[0][0]).toEqual(WORLD);
    const since = Date.now() - Date.parse(mockListens.mock.calls[0][1]);
    expect(Math.round(since / 86_400_000)).toBe(30);
    expect(screen.getByText('2 places, 1 Listen')).toBeTruthy();
    expect(animateToRegion).toHaveBeenCalledTimes(1);
    for (const name of ['Cottonwood Wash', 'Spruce Gulch post', 'Cactus Wren']) expect(screen.getByTestId(`pin ${name}`)).toBeTruthy();
  });

  test('the list has everything until someone moves the map, whatever area it reports', async () => {
    await open();
    await reported(BIG_BEND);
    await tick(1_000);
    expect(mockListens).toHaveBeenCalledTimes(1);
    expect(screen.getByText('2 places, 1 Listen')).toBeTruthy();
    expect(screen.queryByText('Other places')).toBeNull();
  });

  test('someone who moves it while the pins load is not pulled away', async () => {
    const reads = holdListens();
    await open();
    await moveTo(BIG_BEND);
    await tick(400);
    await act(async () => reads[reads.length - 1].resolve([]));
    expect(animateToRegion).not.toHaveBeenCalled();
  });

  test('a tap on it while the pins load still lets it show them all', async () => {
    const reads = holdListens();
    await open();
    await tap();
    await act(async () => reads[0].resolve([]));
    expect(animateToRegion).toHaveBeenCalledTimes(1);
    await act(() => screen.getByTestId('map').props.onRegionChangeStart(BIG_BEND));
    await reported(BIG_BEND);
    expect(screen.queryByText('Other places')).toBeNull();
  });

  test("on Android only a move that Google's map calls a gesture counts, not one that centres a tapped pin", async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockHasKey = true;
    await open();
    await fireEvent(screen.getByTestId('map space'), 'touchStart');
    await fireEvent(screen.getByTestId('map space'), 'touchEnd');
    const start = (isGesture?: boolean) =>
      act(() => screen.getByTestId('map').props.onRegionChangeStart(BIG_BEND, { isGesture }));
    await start(false);
    await reported(BIG_BEND);
    expect(screen.getByText('2 places, 1 Listen')).toBeTruthy();
    await start(true);
    await reported(BIG_BEND);
    mockHasKey = null;
    expect(screen.getByText('1 place, 1 Listen in view')).toBeTruthy();
  });

  test('a tap just before it shows every pin does not make that move someone\'s', async () => {
    const reads = holdListens();
    await open();
    await fireEvent(screen.getByTestId('map space'), 'touchStart');
    await fireEvent(screen.getByTestId('map space'), 'touchEnd');
    await act(async () => reads[0].resolve([]));
    expect(animateToRegion).toHaveBeenCalledTimes(1);
    await act(() => screen.getByTestId('map').props.onRegionChangeStart(BIG_BEND));
    await reported(BIG_BEND);
    expect(screen.getByText('2 places, 0 Listens')).toBeTruthy();
  });

  test('it never asks where the person is', async () => {
    await open();
    expect(Object.keys(screen.getByTestId('map').props)).not.toContain('showsUserLocation');
  });

  test('Listens out of view are not listed', async () => {
    mockListens.mockResolvedValue([listen('a', 29.25, -103.25), listen('b', 39.6, -105.6, [heard('Verdin')])]);
    await open();
    expect(screen.getByText('Verdin')).toBeTruthy();
    await moveTo(BIG_BEND);
    expect(screen.queryByText('Verdin')).toBeNull();
    expect(screen.getByText('1 place, 1 Listen in view')).toBeTruthy();
  });

  test('moving within a complete answer asks the server nothing', async () => {
    await open();
    await moveTo(BIG_BEND);
    await tick(1_000);
    expect(mockListens).toHaveBeenCalledTimes(1);
    expect(mockNodes).toHaveBeenCalledTimes(1);
    expect(screen.getByText('1 place, 1 Listen in view')).toBeTruthy();
  });

  test('every place can be reached from the list, also one out of view', async () => {
    await open();
    await moveTo(BIG_BEND);
    expect(screen.getByRole('header', { name: 'Other places' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: /Spruce Gulch post/ }));
    expect(animateToRegion).toHaveBeenLastCalledWith(expect.objectContaining({ latitude: 39.63, longitude: -105.59 }));
    // It stays where it is in the list, marked, and the map's new area counts.
    expect(screen.queryByText('Chosen on the map')).toBeNull();
    expect(screen.getByRole('button', { name: /Spruce Gulch post/ })).toBeSelected();
    await reported({ ...BIG_BEND, latitude: 39.63, longitude: -105.59 });
    expect(screen.getByText('1 place, 0 Listens in view')).toBeTruthy();
  });

  test('an offline place says so', async () => {
    await open();
    expect(screen.getByText('Place · Desert · 3400 ft · offline, no longer listening')).toBeTruthy();
    expect(screen.getByText('Place · Desert · 3400 ft')).toBeTruthy();
  });

  test('tapping a pin puts it first in the list', async () => {
    await open();
    await act(() => screen.getByTestId('pin Spruce Gulch post').props.onPress());
    const headers = screen.getAllByRole('header').map((header) => header.props.children);
    expect(headers.slice(0, 2)).toEqual(['Map', 'Chosen on the map']);
  });

  test('a chosen place that goes offline says so', async () => {
    await open();
    await act(() => screen.getByTestId('pin Cottonwood Wash').props.onPress());
    mockNodes.mockResolvedValue([{ ...WASH, is_active: false }]);
    await leaveAndReturn();
    // Under "Chosen on the map" and in its own section.
    expect(screen.getAllByText('Place · Desert · 3400 ft · offline, no longer listening')).toHaveLength(2);
  });

  test('a chosen place that leaves the map is not kept, but a failed refresh keeps it', async () => {
    await open();
    await act(() => screen.getByTestId('pin Cottonwood Wash').props.onPress());
    mockNodes.mockRejectedValueOnce(new ReadError('unreachable'));
    await leaveAndReturn();
    expect(screen.getByText('Chosen on the map')).toBeTruthy();
    mockNodes.mockResolvedValue([GULCH]);
    await leaveAndReturn();
    expect(screen.queryByText('Chosen on the map')).toBeNull();
    expect(screen.queryByText('Cottonwood Wash')).toBeNull();
  });

  test('a place at sea level has its elevation', async () => {
    mockNodes.mockResolvedValue([{ ...WASH, elevation_m: 0 }]);
    await open();
    expect(screen.getByText('Place · Desert · 0 ft')).toBeTruthy();
  });

  test('a chosen Listen that is taken back is not kept', async () => {
    await open();
    await act(() => screen.getByTestId('pin Cactus Wren').props.onPress());
    expect(screen.getByText('Chosen on the map')).toBeTruthy();
    mockListens.mockResolvedValue([]);
    await leaveAndReturn();
    expect(screen.queryByText('Chosen on the map')).toBeNull();
    expect(screen.queryByText('Cactus Wren')).toBeNull();
    // Nor does it come back once its spot is out of view.
    await moveTo({ ...BIG_BEND, latitude: 45 });
    expect(screen.queryByText('Chosen on the map')).toBeNull();
  });

  test('a chosen Listen follows a change to its recordings', async () => {
    mockListens.mockResolvedValue([]);
    mockSessions.mockResolvedValue([session('s', 29.25, -103.25, { capture_count: 3 })]);
    await open();
    await act(() => screen.getByTestId('pin Verdin').props.onPress());
    mockSessions.mockResolvedValue([session('s', 29.25, -103.25, { capture_count: 2, species: [heard('Canyon Wren')] })]);
    await leaveAndReturn();
    // Under "Chosen on the map" and in its own section.
    expect(screen.getAllByText('Canyon Wren')).toHaveLength(2);
    expect(screen.getAllByText(/2 spots/)).toHaveLength(2);
  });

  test('a chosen Listen shows a name its listener has added since, also once out of view', async () => {
    mockListens.mockResolvedValue([]);
    mockSessions.mockResolvedValue([session('s', 29.25, -103.25)]);
    await open();
    await act(() => screen.getByTestId('pin Verdin').props.onPress());
    mockSessions.mockResolvedValue([session('s', 29.25, -103.25, { listener_handle: 'newname' })]);
    await leaveAndReturn();
    // Under "Chosen on the map" and in its own section.
    expect(screen.getAllByText(/newname/)).toHaveLength(2);
    await moveTo({ ...BIG_BEND, latitude: 45 });
    expect(screen.getByText('Chosen on the map')).toBeTruthy();
    expect(screen.getAllByText(/newname/)).toHaveLength(1);
  });

  test('only confident voices that are not hidden are shown, the surest first', async () => {
    mockListens.mockResolvedValue([
      listen('mixed', 29.25, -103.25, [heard('Verdin', 0.5), heard('Human vocal', 0.99), heard('Canyon Towhee', 0.3), heard('House Finch', 0.29)]),
      listen('hidden', 29.25, -103.25, [heard('Dog', 0.9), heard('House Finch', 0.1)]),
      { ...listen('empty', 29.25, -103.25), species: null },
    ]);
    await open();
    expect(screen.getByText('Verdin and 1 other')).toBeTruthy();
    expect(screen.getByText('2 places, 1 Listen')).toBeTruthy();
    expect(screen.queryByText(/Human|Dog|House Finch/)).toBeNull();
    expect(screen.getByText('Listen · 2d ago · @fieldtest')).toBeTruthy();
  });

  test('"Show all" goes back to everything', async () => {
    await open();
    await moveTo(BIG_BEND);
    await press('Show all');
    await tick();
    expect(animateToRegion).toHaveBeenCalledTimes(2);
    expect(screen.getByText('2 places, 1 Listen')).toBeTruthy();
  });
});

describe('more Listens than one answer holds', () => {
  const many = Array.from({ length: 50 }, (_, i) => listen(`w${i}`, 29.25, -103.25));

  test('the map says so, and asks again for a smaller area, once it is at rest', async () => {
    mockListens.mockResolvedValue(many);
    await open();
    expect(screen.getByText('There may be more Listens than are shown. Zoom in to see them.')).toBeTruthy();
    const reads = holdListens();
    for (const latitude of [29.1, 29.2, 29.3]) {
      await moveTo({ ...BIG_BEND, latitude });
      await tick(100);
    }
    expect(reads).toHaveLength(0);
    await tick(400);
    expect(reads).toHaveLength(1);
    expect(reads[0].box.south).toBeCloseTo(28.8);
    await act(async () => reads[0].resolve([listen('one', 29.3, -103.25)]));
    expect(screen.getByText('1 place, 1 Listen in view')).toBeTruthy();
    expect(screen.queryByText(/There may be more/)).toBeNull();
  });

  test('loading again changes neither the note nor the size of the map, which would load again', async () => {
    mockListens.mockResolvedValue(many);
    await open();
    await layout('room', 700);
    await layout('sheet header', 260);
    await moveTo(BIG_BEND);
    await tick(400);
    const bottom = mapBottom();
    expect(bottom).toBe(380);
    const reads = holdListens();
    await moveTo({ ...BIG_BEND, latitudeDelta: 0.9 });
    expect(screen.getByText(/There may be more/)).toBeTruthy();
    await layout('sheet header', 180);
    expect(mapBottom()).toBe(bottom);
    await tick(400);
    // The same area again, as after a change of size, is not read again.
    await act(async () => reads[0].resolve(many));
    await reported({ ...BIG_BEND, latitudeDelta: 0.9 });
    await tick(1_000);
    expect(reads).toHaveLength(1);
  });

  test('a slow, older answer never replaces a newer one', async () => {
    mockListens.mockResolvedValue(many);
    await open();
    const reads = holdListens();
    await moveTo(BIG_BEND);
    await tick(400);
    await moveTo({ ...BIG_BEND, latitudeDelta: 2 });
    await tick(400);
    expect(reads.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    await act(async () => reads[1].resolve([listen('new', 29.25, -103.25, [heard('Verdin')])]));
    await act(async () => reads[0].resolve([listen('old', 29.25, -103.25, [heard('Canyon Towhee')])]));
    expect(screen.getAllByText('Verdin')).toHaveLength(1);
    expect(screen.queryByText('Canyon Towhee')).toBeNull();
  });

  test('a full answer with no voice to show is not called empty', async () => {
    mockListens.mockResolvedValue(Array.from({ length: 50 }, (_, i) => listen(`d${i}`, 29.25, -103.25, [heard('Dog')])));
    await open();
    expect(screen.queryByText(/There are no Listens/)).toBeNull();
    expect(screen.getByText(/There may be more/)).toBeTruthy();
  });
});

describe('showing every pin', () => {
  test('"Show all" after a first load that failed waits for the new answer', async () => {
    mockListens.mockRejectedValueOnce(new ReadError('unreachable'));
    await open();
    expect(screen.getByRole('alert')).toBeTruthy();
    await moveTo(BIG_BEND);
    await tick(400);
    expect(screen.queryByRole('alert')).toBeNull();
    const reads = holdListens();
    animateToRegion.mockReset();
    await press('Show all');
    await tick();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(animateToRegion).not.toHaveBeenCalled();
    await act(async () => reads[0].resolve([listen('far', -40, 170)]));
    expect(animateToRegion).toHaveBeenCalledTimes(1);
    expect(animateToRegion.mock.calls[0][0].latitudeDelta).toBeGreaterThan(70);
  });

  test('a load that failed in part is shown, and all of it once the rest loads', async () => {
    mockNodes.mockRejectedValueOnce(new ReadError('unreachable'));
    await open();
    expect(animateToRegion.mock.lastCall![0].latitudeDelta).toBe(0.2);
    await press('Try again');
    await tick();
    expect(animateToRegion.mock.lastCall![0].latitudeDelta).toBeGreaterThan(10);
  });

  test('does not pull the map from under a finger that is moving it', async () => {
    const reads = holdListens();
    await open();
    await fireEvent(screen.getByTestId('map space'), 'touchStart');
    await act(() => screen.getByTestId('map').props.onRegionChangeStart(BIG_BEND));
    await act(async () => reads[0].resolve([]));
    expect(animateToRegion).not.toHaveBeenCalled();
    await reported(BIG_BEND);
    expect(screen.getByText('Other places')).toBeTruthy();
  });
});

describe('Listens posted from the portal', () => {
  test('are shown with the rest, the newest first, by the same rules', async () => {
    mockSessions.mockResolvedValue([
      // The same id as a Listen: they come from different tables.
      session('a', 29.26, -103.26, { capture_count: 3 }),
      session('hidden', 29.26, -103.26, { species: [heard('Dog'), heard('House Finch', 0.2)] }),
    ]);
    // React says so when two pins or rows share a key.
    const complaints = jest.spyOn(console, 'error');
    await open();
    expect(complaints).not.toHaveBeenCalled();
    expect(screen.getByText('2 places, 2 Listens')).toBeTruthy();
    expect(screen.getByText('Listen · 3 spots · 1d ago')).toBeTruthy();
    const titles = screen.getAllByText(/^(Verdin|Cactus Wren)$/).map((text) => text.props.children);
    expect(titles).toEqual(['Verdin', 'Cactus Wren']);
    expect(mockSessions.mock.calls[0].slice(0, 2)).toEqual(mockListens.mock.calls[0].slice(0, 2));
  });

  test('a full answer of them alone says that there may be more', async () => {
    mockSessions.mockResolvedValue(Array.from({ length: 50 }, (_, i) => session(`s${i}`, 29.25, -103.25)));
    await open();
    expect(screen.getByText(/There may be more/)).toBeTruthy();
    // Only the source that was cut off is read again for a smaller area.
    await moveTo(BIG_BEND);
    await tick(400);
    expect([mockListens, mockSessions].map((read) => read.mock.calls.length)).toEqual([1, 2]);
  });

  test.each([
    ['them', 'refused', mockSessions, 'Cactus Wren'],
    ['them', 'unreachable', mockSessions, 'Cactus Wren'],
    ['the others', 'refused', mockListens, 'Verdin'],
    ['the others', 'unreachable', mockListens, 'Verdin'],
  ] as const)('when %s fail to load (%s), the rest is not given as everything', async (_name, problem, failing, shown) => {
    mockSessions.mockResolvedValue([session('s', 29.26, -103.26)]);
    failing.mockReset().mockRejectedValue(new ReadError(problem));
    await open();
    expect(screen.getByText(shown)).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Listens could not be loaded\..* may be old or incomplete\.$/);
    expect(screen.getByText('2 places')).toBeTruthy();
  });

  test('a server that answered one of the two is not called a bad connection', async () => {
    mockListens.mockRejectedValue(new ReadError('unreachable'));
    mockSessions.mockRejectedValue(new ReadError('refused'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(/Magora had a problem/);
  });

  test('nothing is called empty until both have answered', async () => {
    mockListens.mockResolvedValue([]);
    mockSessions.mockReturnValue(new Promise(() => {}));
    await open();
    expect(screen.queryByText(/There are no Listens/)).toBeNull();
    expect(screen.getByText('2 places, looking for Listens…')).toBeTruthy();
  });
});

describe('what it says while and when there is nothing', () => {
  test('loading', async () => {
    holdListens();
    mockNodes.mockReturnValue(new Promise(() => {}));
    await open();
    expect(screen.getByText('Looking for places…, looking for Listens…')).toBeTruthy();
    expect(screen.queryByText(/There are no/)).toBeNull();
  });

  test('empty', async () => {
    mockNodes.mockResolvedValue([]);
    mockListens.mockResolvedValue([]);
    await open();
    expect(screen.getByText('There are no places yet.')).toBeTruthy();
    expect(screen.getByText('There are no Listens to show from the last 30 days.')).toBeTruthy();
  });

  test('offline, then back', async () => {
    mockNodes.mockRejectedValue(new ReadError('unreachable'));
    mockListens.mockRejectedValue(new ReadError('unreachable'));
    mockSessions.mockRejectedValue(new ReadError('unreachable'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Places and Listens could not be loaded. Check your connection, then try again.',
    );
    expect(screen.queryByText(/There are no/)).toBeNull();
    mockNodes.mockResolvedValue([WASH]);
    mockListens.mockResolvedValue([]);
    mockSessions.mockResolvedValue([]);
    await press('Try again');
    await tick();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('1 place, 0 Listens')).toBeTruthy();
    expect(animateToRegion).toHaveBeenCalledTimes(1);
  });

  test('one part refused: the other still shows', async () => {
    mockListens.mockRejectedValue(new ReadError('refused'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Listens could not be loaded. Magora had a problem. Try again in a while. What is shown may be old or incomplete.',
    );
    expect(screen.getByText('2 places')).toBeTruthy();
    expect(screen.getByText('Not loaded.')).toBeTruthy();
  });

  test('a failed refresh keeps what was there', async () => {
    await open();
    mockNodes.mockRejectedValue(new ReadError('unreachable'));
    mockListens.mockRejectedValue(new ReadError('unreachable'));
    await leaveAndReturn();
    expect(mockListens).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent(/What is shown may be old or incomplete\.$/);
    expect(screen.getByText('2 places, 1 Listen')).toBeTruthy();
  });
});

describe('the sheet', () => {
  const more = () => screen.getByRole('button', { name: 'Raise list' });
  const less = () => screen.getByRole('button', { name: 'Lower list' });

  test('its buttons go through all three heights', async () => {
    await open();
    await fireEvent.press(more());
    expect(more()).toBeDisabled();
    // The sheet covers the map now, so neither phone's screen reader may go there.
    const space = screen.getByTestId('map space', { includeHiddenElements: true });
    expect(space.props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
    await fireEvent.press(less());
    expect(screen.getByTestId('map')).toBeTruthy();
    await fireEvent.press(less());
    expect(less()).toBeDisabled();
    // The rows are still there, so that they do not vanish as the sheet goes down, but out of reach.
    const body = screen.getByTestId('sheet body', { includeHiddenElements: true });
    expect(body.props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
    expect(screen.queryByRole('button', { name: /Cottonwood Wash/ })).toBeNull();
    expect(screen.getByText('2 places, 1 Listen')).toBeTruthy();
    await fireEvent.press(more());
    expect(screen.getByText('Cottonwood Wash')).toBeTruthy();
  });

  test('a tapped pin opens a closed sheet', async () => {
    await open();
    await fireEvent.press(less());
    await act(() => screen.getByTestId('pin Cottonwood Wash').props.onPress());
    expect(screen.getByRole('header', { name: 'Chosen on the map' })).toBeTruthy();
  });

  test('its text scrolls when there is too much, and then only the grip drags the sheet', async () => {
    await open();
    await layout('room', 700);
    // Every view that can hold a drag keeps its handlers, so that a drag under way always ends.
    for (const testID of ['sheet header', 'sheet grip']) expect(screen.getByTestId(testID).props.onResponderRelease).toBeTruthy();
    const refuses = (testID: string) => screen.getByTestId(testID).props.onMoveShouldSetResponder === refuse;
    const drags = (testID: string) => !refuses(testID);
    const tall = (height: number) => act(() => screen.getByTestId('sheet status').props.onContentSizeChange(400, height));
    await tall(180);
    expect([drags('sheet header'), drags('sheet grip')]).toEqual([true, false]);
    await tall(400);
    expect([drags('sheet header'), drags('sheet grip')]).toEqual([false, true]);
    expect(screen.getByTestId('sheet status').props.scrollEnabled).toBe(true);
  });

  const height = () => StyleSheet.flatten(screen.getByTestId('sheet').props.style).height;
  /** A finger on the sheet's header, first at 400. */
  function newFinger() {
    let y = 400;
    /** Moves it to `next`, as React Native reports it. */
    return (handler: 'onResponderGrant' | 'onResponderMove' | 'onResponderRelease', next: number, at: number) => {
      const touch = { touchActive: true, startPageX: 0, startPageY: 400, startTimeStamp: 1, currentPageX: 0, currentPageY: next, currentTimeStamp: at, previousPageX: 0, previousPageY: y, previousTimeStamp: at - 1 };
      y = next;
      const touchHistory = { touchBank: [touch], numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: at };
      return act(() => screen.getByTestId('sheet header').props[handler]({ touchHistory, nativeEvent: { touches: [touch] }, persist: () => {} }));
    };
  }

  test('data that arrives during a drag does not start it over', async () => {
    const reads = holdListens();
    await open();
    await layout('room', 700);
    await layout('sheet header', 150);
    await tick(1_000);
    const finger = newFinger();
    expect(height()).toBe(350);
    await finger('onResponderGrant', 400, 1);
    await finger('onResponderMove', 350, 100);
    expect(height()).toBe(400);
    await act(async () => reads[0].resolve([]));
    await layout('sheet header', 260);
    await tick(1_000);
    expect(height()).toBe(400);
    await finger('onResponderMove', 340, 2_000);
    expect(height()).toBe(410);
    await finger('onResponderRelease', 340, 2_001);
    await tick(1_000);
    // Half, now that the header is taller.
    expect(height()).toBe(380);
  });

  test('a drag that catches the sheet as it moves starts from where it is', async () => {
    await open();
    await layout('room', 700);
    await layout('sheet header', 150);
    await tick(1_000);
    await fireEvent.press(more());
    await tick(100);
    const caught = height();
    expect(caught).toBeGreaterThan(350);
    expect(caught).toBeLessThan(690);
    const finger = newFinger();
    await finger('onResponderGrant', 400, 1);
    await finger('onResponderMove', 390, 100);
    expect(height()).toBeCloseTo(caught + 10);
    // Nor does it go on moving under the finger.
    await tick(1_000);
    expect(height()).toBeCloseTo(caught + 10);
  });

  test('choosing a row on a full sheet uncovers the map', async () => {
    await open();
    await fireEvent.press(more());
    await fireEvent.press(screen.getByRole('button', { name: /Cottonwood Wash/ }));
    expect(more()).toBeEnabled();
    expect(screen.getByTestId('map')).toBeTruthy();
  });

  test('heights leave room for the list and the map, also with a tall header', () => {
    expect(sheetHeights(700, 180)).toEqual({ peek: 180, half: 350, full: 700 });
    expect(sheetHeights(700, 315)).toEqual({ peek: 315, half: 435, full: 700 });
    expect(sheetHeights(300, 135)).toEqual({ peek: 135, half: 220, full: 300 });
    // The header was measured in a taller window.
    expect(sheetHeights(300, 315)).toEqual({ peek: 179, half: 220, full: 300 });
  });

  test('a drag ends at the nearest height', () => {
    const heights = sheetHeights(700, 180);
    expect([100, 260, 270, 520, 530].map((height) => levelAt(height, heights))).toEqual(['peek', 'peek', 'half', 'half', 'full']);
  });
});

describe('a build with no Google key', () => {
  const as = (os: typeof Platform.OS, hasKey: boolean) => {
    jest.replaceProperty(Platform, 'OS', os);
    mockHasKey = hasKey;
  };
  afterEach(() => {
    mockHasKey = null;
  });

  test('on Android the map says so, and the list still works', async () => {
    as('android', false);
    const app = await open();
    expect(screen.queryByTestId('map')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/^This build of Magora has no map key/);
    expect(screen.getByText('Cottonwood Wash')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show all|Cottonwood/ })).toBeNull();
    // With no map to show it on, the row itself opens the place.
    await fireEvent.press(screen.getByRole('link', { name: /^Cottonwood Wash/ }));
    expect(decodeURIComponent(app.getPathname())).toBe('/place/Cottonwood Wash');
  });

  test('with a key Android draws the map, and an iPhone needs none', async () => {
    as('android', true);
    await open();
    expect(screen.getByTestId('map')).toBeTruthy();
    await screen.unmount();
    as('ios', false);
    await open();
    expect(screen.getByTestId('map')).toBeTruthy();
  });
});

test('on Android a map that is not ready is never asked for its area, nor moved', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockHasKey = true;
  holdMap(true);
  await open();
  await moveTo(BIG_BEND);
  await layout('map space', 500);
  await tick(200);
  expect(screen.queryByRole('button', { name: /Cottonwood Wash/ })).toBeNull();
  mockHasKey = null;
  expect(getMapBoundaries).not.toHaveBeenCalled();
  expect(animateToRegion).not.toHaveBeenCalled();
});

test('on Android a change of size asks the map for its new area', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockHasKey = true;
  getMapBoundaries.mockResolvedValue({
    northEast: { latitude: 30, longitude: -102 },
    southWest: { latitude: 28, longitude: -104 },
  });
  await open();
  // Not before someone moves the map, nor after a tap.
  await layout('map space', 300);
  await tap();
  await layout('map space', 320);
  await tick(200);
  expect(getMapBoundaries).not.toHaveBeenCalled();
  await moveTo({ ...BIG_BEND, latitude: 45 });
  expect(screen.getByText('0 places, 0 Listens in view')).toBeTruthy();
  await layout('map space', 500);
  await tick(200);
  mockHasKey = null;
  expect(screen.getByText('1 place, 1 Listen in view')).toBeTruthy();
});

test('the web list shows the same, with nothing to press', async () => {
  await open(WebScreen);
  expect(screen.queryByTestId('map')).toBeNull();
  for (const name of ['Cottonwood Wash', 'Spruce Gulch post', 'Cactus Wren']) expect(screen.getByText(name)).toBeTruthy();
  expect(screen.queryAllByRole('button')).toEqual([]);
});

test('ago', () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  const at = (minutes: number) => ago(new Date(now - minutes * 60_000).toISOString(), now);
  expect([-5, 0, 5, 90, 60 * 48].map(at)).toEqual(['just now', 'just now', '5 min ago', '2h ago', '2d ago']);
});
