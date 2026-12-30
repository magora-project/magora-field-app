// The reads and writes of a place where the contract tests cannot reach: more rows than one
// answer holds, days of odd lengths, and answers that never come. The Supabase client is real.
import { execFileSync } from 'child_process';

import { createClient } from '@supabase/supabase-js';

import { claimHandle, myListener } from '../../src/data/listener';
import { followPlace, isFollowing, placeNotice, startOfDay } from '../../src/data/place';

const mockFetch = jest.fn();
jest.mock('../../src/lib/supabase', () => ({
  get supabase() {
    return mockClient;
  },
}));
const mockClient = createClient('http://127.0.0.1:54321', 'k', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: (...args) => mockFetch(...args) },
});

const WASH = '20000000-0000-4000-8000-000000000001';
const USER = '10000000-0000-4000-8000-000000000001';
const answer = (rows: unknown, status = 200) => new Response(JSON.stringify(rows), { status });
const NODE = { id: WASH, name: 'Cottonwood Wash', habitat_type: null, elevation_m: null, elevation_unit: null, is_active: true };
const wrens = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `d${from + i}`, species_name: 'Cactus Wren', raw_label: null }));

type Reply = () => Response | Promise<Response>;
/** Answers each of the three reads by itself. Returns the addresses asked for each. */
function answerWith({ node = () => answer([NODE]), today = () => answer([]), newest = () => answer([]) }: Partial<Record<'node' | 'today' | 'newest', Reply>>) {
  const asked = { node: [] as URL[], today: [] as URL[], newest: [] as URL[] };
  mockFetch.mockImplementation(async (url) => {
    const at = new URL(url);
    const which = at.pathname.endsWith('/nodes') ? 'node' : at.searchParams.has('detected_at') ? 'today' : 'newest';
    asked[which].push(at);
    return { node, today, newest }[which]();
  });
  return asked;
}

beforeEach(() => mockFetch.mockReset());
afterEach(() => jest.useRealTimers());

test('today is read a page at a time, and a voice that moved between pages counts once', async () => {
  const pages = [wrens(0, 1_000), wrens(999, 3)];
  const asked = answerWith({ today: () => answer(pages.shift()) });
  expect((await placeNotice(WASH)).heardToday).toEqual([{ species: 'Cactus Wren', count: 1_002 }]);
  expect(asked.today.map(({ searchParams }) => searchParams.get('offset'))).toEqual(['0', '1000']);
  expect(asked.today[0].searchParams.get('order')).toBe('detected_at.asc,id.asc');
  expect(asked.today[0].searchParams.get('detected_at')).toBe(`gte.${startOfDay(new Date()).toISOString()}`);
});

test('a count that midnight falls in belongs to the day it began', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'queueMicrotask'], now: new Date(2026, 11, 30, 23, 59, 59) });
  answerWith({
    today: () => {
      jest.setSystemTime(new Date(2026, 11, 31, 0, 0, 5));
      return answer(wrens(0, 1));
    },
  });
  expect((await placeNotice(WASH)).day).toBe(new Date(2026, 11, 30).getTime());
});

test('a page that fails fails the read, rather than giving a part as the count', async () => {
  const pages = [answer(wrens(0, 1_000)), answer({ message: 'no' }, 500)];
  answerWith({ today: () => pages.shift()! });
  await expect(placeNotice(WASH)).rejects.toMatchObject({ problem: 'refused' });
});

test("both lists have the portal's filters, and only the newest 30 are listed", async () => {
  const asked = answerWith({});
  await placeNotice(WASH);
  for (const { searchParams } of [...asked.today, ...asked.newest]) {
    expect(searchParams.get('node_id')).toBe(`eq.${WASH}`);
    expect(searchParams.get('confidence')).toBe('gte.0.3');
    expect(searchParams.get('or')).toBe('(range_status.is.null,range_status.neq.quarantined)');
  }
  expect(asked.newest[0].searchParams.get('limit')).toBe('30');
  expect(asked.newest[0].searchParams.get('order')).toBe('detected_at.desc');
  expect(asked.node[0].searchParams.get('select')).toBe('id,name,habitat_type,elevation_m,elevation_unit,is_active');
});

test('a voice is named by its raw label when it has no name, and left out when it has neither', async () => {
  const row = (id: string, species_name: string | null, raw_label: string | null) => ({ id, species_name, raw_label, detected_at: '2026-12-01T00:00:00Z' });
  const rows = [row('a', null, 'Verdin'), row('b', null, null), row('c', null, 'Human vocal')];
  answerWith({ today: () => answer(rows), newest: () => answer(rows) });
  const { heardToday, recentDetections } = await placeNotice(WASH);
  expect(heardToday).toEqual([{ species: 'Verdin', count: 1 }]);
  expect(recentDetections.map(({ species }) => species)).toEqual(['Verdin']);
});

test('an id that cannot be one is never sent', async () => {
  for (const id of ['', 'nope', `${WASH}0`, `${WASH}?x=1`, `../${WASH}`]) {
    await expect(placeNotice(id)).rejects.toMatchObject({ name: 'NoPlaceError' });
  }
  expect(mockFetch).not.toHaveBeenCalled();
});

// Each time zone needs a process of its own: this one's is fixed.
const startIn = (TZ: string, now: string, days = 0) =>
  execFileSync(process.execPath, ['-p', `(${startOfDay})(new Date('${now}'), ${days}).toISOString()`], {
    env: { ...process.env, TZ },
    encoding: 'utf8',
  }).trim();

test.each([
  // The clocks go forward at 02:00, so this day has 23 hours, and back, so this one has 25.
  ['America/New_York', '2026-03-08T20:00:00Z', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
  ['America/New_York', '2026-11-01T20:00:00Z', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  // Midnight itself is skipped: the day starts at 01:00.
  ['Africa/Cairo', '2026-04-24T10:00:00Z', '2026-04-23T22:00:00.000Z', '2026-04-24T21:00:00.000Z'],
  // Midnight comes twice: the day starts at the first.
  ['America/Havana', '2026-11-01T12:00:00Z', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  // Another date than in UTC.
  ['Pacific/Auckland', '2026-12-30T17:00:00Z', '2026-12-30T11:00:00.000Z', '2026-12-31T11:00:00.000Z'],
])('the local day in %s at %s starts at %s and ends at %s', (zone, now, start, end) => {
  expect([startIn(zone, now), startIn(zone, now, 1)]).toEqual([start, end]);
});

test('a read or write that never answers ends, and its request is dropped', async () => {
  jest.useFakeTimers();
  mockFetch.mockReturnValue(new Promise(() => {}));
  const calls = [placeNotice(WASH), followPlace(WASH, USER), isFollowing(WASH, USER), myListener(USER), claimHandle(USER, 'wren')];
  const ends = Promise.all(calls.map((call) => expect(call).rejects.toMatchObject({ problem: 'unreachable' })));
  await jest.advanceTimersByTimeAsync(15_000);
  await ends;
  expect(mockFetch.mock.calls).toHaveLength(7);
  for (const [, { signal }] of mockFetch.mock.calls) expect(signal.aborted).toBe(true);
});

test('a write whose answer is lost is sent once', async () => {
  mockFetch.mockRejectedValue(new TypeError('Network request failed'));
  await expect(followPlace(WASH, USER)).rejects.toMatchObject({ problem: 'unreachable' });
  await expect(claimHandle(USER, 'wren')).rejects.toMatchObject({ problem: 'unreachable' });
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

test('a profile that cannot be read is not the same as none', async () => {
  mockFetch.mockResolvedValueOnce(answer([]));
  await expect(myListener(USER)).resolves.toBeNull();
  mockFetch.mockResolvedValueOnce(answer({ message: 'no' }, 500));
  await expect(myListener(USER)).rejects.toMatchObject({ problem: 'refused' });
});
