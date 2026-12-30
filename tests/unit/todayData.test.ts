// The Today feed where the contract tests cannot reach: full reads, one source failing, and
// many follows. The Supabase client is real.
import { createClient } from '@supabase/supabase-js';

import { todayFeed } from '../../src/data/today';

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

const USER = '10000000-0000-4000-8000-000000000001';
const START = Date.parse('2026-12-01T00:00:00Z');
/** `n` minutes before START, so a greater `n` is older. */
const at = (n: number) => new Date(START - n * 60_000).toISOString();
const answer = (rows: unknown, status = 200) => new Response(JSON.stringify(rows), { status });
const range = <T,>(from: number, to: number, make: (n: number) => T) => Array.from({ length: to - from }, (_, i) => make(from + i));

const wren = { common_name: 'Cactus Wren', scientific_name: 'C', confidence: 0.8 };
const listen = (n: number, species = [wren]) => ({ id: `l${n}`, detected_at: at(n), lat: 1, lon: 1, species, listener_handle: null });
const outing = (n: number) => ({ id: `s${n}`, started_at: at(n), lat: 1, lon: 1, species: [wren], listener_handle: null, capture_count: 1 });
const voice = (n: number, species_name: string | null = 'Verdin') => ({ id: `d${n}`, node_id: 'p', species_name, raw_label: null, detected_at: at(n), nodes: { name: 'Wash' } });

type Reply = (url: URL) => Response | Promise<Response>;
/** Answers by table. Returns the addresses asked for. */
function serve(tables: Record<string, Reply>): URL[] {
  const asked: URL[] = [];
  mockFetch.mockImplementation(async (input) => {
    const url = new URL(input);
    asked.push(url);
    return tables[url.pathname.split('/').pop()!](url);
  });
  return asked;
}
const publicFeed = (listens: Reply, outings: Reply) => serve({ public_mobile_detections: listens, public_listen_sessions: outings });
const oldest = (items: { at: string }[]) => items[items.length - 1].at;

beforeEach(() => mockFetch.mockReset());

test('signed out, it asks for the whole world with no time limit', async () => {
  const asked = publicFeed(() => answer([]), () => answer([]));
  expect(await todayFeed(null)).toEqual({ items: [], end: true, mayMiss: false, missing: null });
  expect(asked.map(({ searchParams: q }) => [q.get('detected_at') ?? q.get('started_at'), q.get('lat'), q.get('limit')]).sort()).toEqual([
    ['gte.1970-01-01T00:00:00.000Z', 'gte.-90', '50'],
    ['gte.1970-01-01T00:00:00.000Z', 'gte.-90', '50'],
  ]);
});

test('the list stops where the first of two sources was cut off', async () => {
  // Listens 0 to 49 and cut off there; outings much older too, all of them read.
  publicFeed(() => answer(range(0, 50, (n) => listen(n))), () => answer([outing(10.5), outing(49.5), outing(900)]));
  const { items, mayMiss } = await todayFeed(null);
  expect(mayMiss).toBe(true);
  expect(items).toHaveLength(51);
  expect(items.map(({ key }) => key)).toContain('session s10.5');
  expect(oldest(items)).toBe(at(49));
});

test('when both were cut off, it stops at the newer of the two cuts', async () => {
  publicFeed(() => answer(range(0, 50, (n) => listen(n))), () => answer(range(0, 50, (n) => outing(n / 2 + 0.25))));
  const { items } = await todayFeed(null);
  expect(oldest(items)).toBe(at(24.75));
});

test('the cut is where the read ended, also when its last Listens have no voice to show', async () => {
  const dogs = [{ ...wren, common_name: 'Dog' }];
  publicFeed(() => answer(range(0, 50, (n) => listen(n, n < 5 ? [wren] : dogs))), () => answer([outing(30), outing(60)]));
  const { items, mayMiss } = await todayFeed(null);
  expect(items.map(({ key }) => key)).toEqual([...range(0, 5, (n) => `listen l${n}`), 'session s30']);
  expect(mayMiss).toBe(true);
});

test('a Listen and an outing with the same id have keys of their own', async () => {
  publicFeed(() => answer([{ ...listen(1), id: 'x' }]), () => answer([{ ...outing(2), id: 'x' }]));
  expect((await todayFeed(null)).items.map(({ key }) => key)).toEqual(['listen x', 'session x']);
});

test.each([
  ['Listens', 'refused', () => publicFeed(() => answer({ message: 'no' }, 500), () => answer([outing(1)])), ['session s1']],
  ['outings', 'unreachable', () => publicFeed(() => answer([listen(1)]), () => Promise.reject(new TypeError('failed'))), ['listen l1']],
] as const)('%s fail alone: the rest is given, and it says that something is missing', async (_what, missing, arrange, keys) => {
  arrange();
  const feed = await todayFeed(null);
  expect(feed.missing).toBe(missing);
  expect(feed.items.map(({ key }) => key)).toEqual(keys);
});

test('when both fail it throws, and an answer at all means the connection works', async () => {
  publicFeed(() => Promise.reject(new TypeError('failed')), () => answer({ message: 'no' }, 500));
  await expect(todayFeed(null)).rejects.toMatchObject({ problem: 'refused' });
  publicFeed(() => Promise.reject(new TypeError('failed')), () => Promise.reject(new TypeError('failed')));
  await expect(todayFeed(null)).rejects.toMatchObject({ problem: 'unreachable' });
});

test('with no follows, no voices are asked for', async () => {
  const asked = serve({ journal_follows: () => answer([]) });
  expect(await todayFeed(USER)).toEqual({ items: [], end: true, mayMiss: false, missing: null });
  expect(asked).toHaveLength(1);
  expect(asked[0].searchParams.get('follower_id')).toBe(`eq.${USER}`);
});

test("the voices are asked for with the portal's filters, from the last 7 days", async () => {
  const asked = serve({ journal_follows: () => answer([{ node_id: 'p' }, { node_id: 'q' }]), detections: () => answer([voice(1)]) });
  const { items } = await todayFeed(USER);
  expect(items).toEqual([{ kind: 'heard', key: 'heard d1', at: at(1), species: 'Verdin', placeId: 'p', placeName: 'Wash' }]);
  const q = asked[1].searchParams;
  expect(q.get('node_id')).toBe('in.(p,q)');
  expect(q.get('confidence')).toBe('gte.0.3');
  expect(q.get('or')).toBe('(range_status.is.null,range_status.neq.quarantined)');
  expect(q.get('order')).toBe('detected_at.desc');
  expect(q.get('limit')).toBe('50');
  const since = Date.parse(q.get('detected_at')!.slice('gte.'.length));
  expect(Math.abs(Date.now() - 7 * 86_400_000 - since)).toBeLessThan(5_000);
});

test('50 voices that are all hidden are not an empty feed', async () => {
  serve({ journal_follows: () => answer([{ node_id: 'p' }]), detections: () => answer(range(0, 50, (n) => voice(n, 'Dog'))) });
  expect(await todayFeed(USER)).toMatchObject({ items: [], mayMiss: true });
});

test('many follows are asked for in parts, and the newest 50 of all are given', async () => {
  const follows = range(0, 150, (n) => ({ node_id: `p${n}` }));
  const asked = serve({
    journal_follows: (url) => {
      const from = Number(url.searchParams.get('offset'));
      return answer(follows.slice(from, from + Number(url.searchParams.get('limit'))));
    },
    // Of the first 100 places the even minutes, of the rest the odd ones.
    detections: (url) => answer(range(0, 50, (n) => voice(url.searchParams.get('node_id')!.includes('(p0,') ? 2 * n : 2 * n + 1))),
  });
  const { items, mayMiss } = await todayFeed(USER);
  expect(asked.filter(({ pathname }) => pathname.endsWith('/detections')).map(({ searchParams }) => searchParams.get('node_id')!.split(',').length)).toEqual([100, 50]);
  expect(items.map(({ key }) => key)).toEqual(range(0, 50, (n) => `heard d${n}`));
  expect(mayMiss).toBe(true);
});

test('parts that are each complete, but too many together, are cut off too', async () => {
  const follows = range(0, 101, (n) => ({ node_id: `p${n}` }));
  serve({
    journal_follows: (url) => answer(follows.slice(Number(url.searchParams.get('offset'))).slice(0, 100)),
    detections: (url) => answer(range(0, 40, (n) => voice(url.searchParams.get('node_id')!.includes('(p0,') ? n : 40 + n))),
  });
  const { items, mayMiss } = await todayFeed(USER);
  expect([items.length, mayMiss]).toEqual([50, true]);
});

test('a failed read of the follows is not an empty feed', async () => {
  serve({ journal_follows: () => answer({ message: 'no' }, 500) });
  await expect(todayFeed(USER)).rejects.toMatchObject({ problem: 'refused' });
});
