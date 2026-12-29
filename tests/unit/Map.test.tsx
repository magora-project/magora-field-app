// The Map screens with the reads and the native map replaced. The real reads run in
// tests/contract/map.contract.test.ts and the web list in tests/smoke/map.smoke.spec.ts.
// No test draws the native map.
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Platform } from 'react-native';
import * as maps from 'react-native-maps';

import { MapError, type Node, type PublicListen } from '../../src/data/map';
import { type BBox, type Region, WORLD } from '../../src/lib/geo';
import { levelAt, sheetHeights } from '../../src/map/MapSheet';
import { MapScreen } from '../../src/map/MapScreen';
import { ago } from '../../src/map/words';

const { MapScreen: WebScreen } = jest.requireActual<typeof import('../../src/map/MapScreen')>('../../src/map/MapScreen.web');
// From __mocks__/react-native-maps.tsx.
const { animateToRegion } = maps as unknown as { animateToRegion: jest.Mock };

const mockNodes = jest.fn();
const mockListens = jest.fn();
jest.mock('../../src/lib/supabase', () => ({ supabase: {} }));
jest.mock('../../src/data/map', () => ({
  ...jest.requireActual('../../src/data/map'),
  listedNodes: (...args: unknown[]) => mockNodes(...args),
  recentPublicListens: (...args: unknown[]) => mockListens(...args),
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
const moveTo = (region: Region) => act(() => screen.getByTestId('map').props.onRegionChangeComplete(region));
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

/** Opens a screen with room to lay the sheet out. */
async function open(Screen: () => React.JSX.Element = MapScreen) {
  await renderRouter({ _layout: () => <Stack />, index: Screen, other: () => null }, { initialUrl: '/' });
  await tick();
}

beforeEach(() => {
  jest.useFakeTimers();
  animateToRegion.mockReset();
  mockNodes.mockReset().mockResolvedValue([WASH, GULCH]);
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

  test('its own first area is ignored until the pins are in', async () => {
    const reads = holdListens();
    await open();
    await moveTo(BIG_BEND);
    await tick(1_000);
    expect(reads).toHaveLength(1);
    expect(reads[0].signal.aborted).toBe(false);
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

  test('only confident voices that are not hidden are shown, the surest first', async () => {
    mockListens.mockResolvedValue([
      listen('mixed', 29.25, -103.25, [heard('Verdin', 0.5), heard('Human vocal', 0.99), heard('Canyon Towhee', 0.7), heard('House Finch', 0.29)]),
      listen('hidden', 29.25, -103.25, [heard('Dog', 0.9), heard('House Finch', 0.1)]),
      { ...listen('empty', 29.25, -103.25), species: null },
    ]);
    await open();
    expect(screen.getByText('Canyon Towhee and 1 other')).toBeTruthy();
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
    expect(screen.getByText('Only the newest Listens are shown, and there may be more. Zoom in to see them.')).toBeTruthy();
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
    expect(screen.queryByText(/there may be more/)).toBeNull();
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
    expect(screen.queryByText(/No Listens were posted/)).toBeNull();
    expect(screen.getByText(/there may be more/)).toBeTruthy();
  });
});

describe('what it says while and when there is nothing', () => {
  test('loading', async () => {
    holdListens();
    mockNodes.mockReturnValue(new Promise(() => {}));
    await open();
    expect(screen.getByText('Looking for places…, looking for Listens…')).toBeTruthy();
    expect(screen.queryByText(/There are no|No Listens/)).toBeNull();
  });

  test('empty', async () => {
    mockNodes.mockResolvedValue([]);
    mockListens.mockResolvedValue([]);
    await open();
    expect(screen.getByText('There are no places yet.')).toBeTruthy();
    expect(screen.getByText('No Listens were posted in the last 30 days.')).toBeTruthy();
  });

  test('offline, then back', async () => {
    mockNodes.mockRejectedValue(new MapError('unreachable'));
    mockListens.mockRejectedValue(new MapError('unreachable'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Places and Listens could not be loaded. Check your connection, then try again.',
    );
    expect(screen.queryByText(/There are no|No Listens/)).toBeNull();
    mockNodes.mockResolvedValue([WASH]);
    mockListens.mockResolvedValue([]);
    await press('Try again');
    await tick();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('1 place, 0 Listens')).toBeTruthy();
    expect(animateToRegion).toHaveBeenCalledTimes(1);
  });

  test('one part refused: the other still shows', async () => {
    mockListens.mockRejectedValue(new MapError('refused'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Listens could not be loaded. Magora had a problem. Try again in a while. What is shown may be old or incomplete.',
    );
    expect(screen.getByText('2 places')).toBeTruthy();
    expect(screen.getByText('Not loaded.')).toBeTruthy();
  });

  test('a failed refresh keeps what was there', async () => {
    await open();
    mockNodes.mockRejectedValue(new MapError('unreachable'));
    mockListens.mockRejectedValue(new MapError('unreachable'));
    const { router } = jest.requireActual<typeof import('expo-router')>('expo-router');
    await act(async () => router.push('/other'));
    await act(async () => router.back());
    await tick();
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
    // The sheet covers the map now, so a screen reader must not go there.
    expect(screen.queryByTestId('map')).toBeNull();
    await fireEvent.press(less());
    expect(screen.getByTestId('map')).toBeTruthy();
    await fireEvent.press(less());
    expect(less()).toBeDisabled();
    expect(screen.queryByText('Cottonwood Wash')).toBeNull();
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

  test('heights fit the space, also with a tall header', () => {
    expect(sheetHeights(700, 180)).toEqual({ peek: 180, half: 350, full: 700 });
    expect(sheetHeights(700, 400)).toEqual({ peek: 400, half: 520, full: 700 });
    expect(sheetHeights(300, 400)).toEqual({ peek: 300, half: 300, full: 300 });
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
    await open();
    expect(screen.queryByTestId('map')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/^This build of Magora has no map key/);
    expect(screen.getByText('Cottonwood Wash')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show all|Cottonwood/ })).toBeNull();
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
