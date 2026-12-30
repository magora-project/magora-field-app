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
const voice = (n: number, species_name: string | null = 'Verdin') => ({ id: `d${n}`, node_id: 'p', species_name, raw_label: null, detected_at: at(n) });
const follow = (node_id: string) => ({ node_id, nodes: { name: `Place ${node_id}` } });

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
  expect(await todayFeed(null)).toEqual({ of: 'everyone', items: [], end: true, mayMiss: false, missing: null });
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

/** Answers the follows as the server would, by the cursor and the limit asked for. */
const servesFollows = (ids: string[]) => (url: URL) => {
  const after = url.searchParams.get('node_id')?.slice('gt.'.length) ?? '';
  return answer(ids.filter((id) => id > after).slice(0, Number(url.searchParams.get('limit'))).map(follow));
};
const rowOf = (rows: object[]) => (url: URL) => {
  const from = Number(url.searchParams.get('offset') ?? 0);
  return answer(rows.slice(from, from + Number(url.searchParams.get('limit'))));
};

test("someone who follows nothing gets everyone's Listens, and no voices are asked for", async () => {
  const asked = serve({
    journal_follows: servesFollows([]),
    public_mobile_detections: () => answer(range(0, 50, (n) => listen(n))),
    public_listen_sessions: () => answer({ message: 'no' }, 500),
  });
  const { of, items, mayMiss, missing } = await todayFeed(USER);
  expect([of, items.length, mayMiss, missing]).toEqual(['everyone', 50, true, 'refused']);
  expect(asked[0].searchParams.get('follower_id')).toBe(`eq.${USER}`);
  expect(asked).toHaveLength(3);
});

test('a followed place where no one was heard is not swapped for everyone', async () => {
  const asked = serve({ journal_follows: servesFollows(['p']), detections: () => answer([]) });
  expect(await todayFeed(USER)).toEqual({ of: 'followed', items: [], end: true, mayMiss: false, missing: null });
  expect(asked).toHaveLength(2);
});

test("the voices are asked for with the portal's filters, from the last 7 days", async () => {
  const asked = serve({ journal_follows: servesFollows(['p', 'q']), detections: () => answer([voice(1)]) });
  const { items } = await todayFeed(USER);
  expect(items).toEqual([
    { kind: 'heard', key: 'heard p Verdin', at: at(1), species: 'Verdin', placeId: 'p', placeName: 'Place p', count: 1, atLeast: false },
  ]);
  const q = asked[1].searchParams;
  expect(q.get('node_id')).toBe('in.(p,q)');
  expect(q.get('confidence')).toBe('gte.0.3');
  expect(q.get('or')).toBe('(range_status.is.null,range_status.neq.quarantined)');
  expect(q.get('order')).toBe('detected_at.desc,id.desc');
  const since = Date.parse(q.get('detected_at')!.slice('gte.'.length));
  expect(Math.abs(Date.now() - 7 * 86_400_000 - since)).toBeLessThan(5_000);
});

test('one row for each species and place, by when it was last heard', async () => {
  const rows = [voice(1), { ...voice(2), node_id: 'q' }, voice(3, 'Elf Owl'), voice(4), voice(5, 'Dog'), voice(6, null)];
  serve({ journal_follows: servesFollows(['p', 'q']), detections: rowOf(rows) });
  const { items } = await todayFeed(USER);
  expect(items.map((item) => item.kind === 'heard' && [item.species, item.placeId, item.count, item.at])).toEqual([
    ['Verdin', 'p', 2, at(1)],
    ['Verdin', 'q', 1, at(2)],
    ['Elf Owl', 'p', 1, at(3)],
  ]);
});

test('the count is of every page, and a voice that moved between pages counts once', async () => {
  const pages = [range(0, 1_000, (n) => voice(n)), range(999, 1_003, (n) => voice(n))];
  serve({ journal_follows: servesFollows(['p']), detections: () => answer(pages.shift()) });
  const { items, mayMiss } = await todayFeed(USER);
  expect(items).toEqual([expect.objectContaining({ count: 1_003, atLeast: false, at: at(0) })]);
  expect(mayMiss).toBe(false);
});

test('there is a most that is read: then the count is the least there were, and older ones may be missing', async () => {
  const asked = serve({ journal_follows: servesFollows(['p']), detections: rowOf(range(0, 9_000, (n) => voice(n))) });
  const { items, mayMiss } = await todayFeed(USER);
  expect(items).toEqual([expect.objectContaining({ count: 5_000, atLeast: true })]);
  expect(mayMiss).toBe(true);
  expect(asked).toHaveLength(6);
});

test('a page that fails fails the feed, rather than giving a part as the count', async () => {
  const pages = [answer(range(0, 1_000, (n) => voice(n))), answer({ message: 'no' }, 500)];
  serve({ journal_follows: servesFollows(['p']), detections: () => pages.shift()! });
  await expect(todayFeed(USER)).rejects.toMatchObject({ problem: 'refused' });
});

test('only the 50 rows last heard are given, with whole counts, and it says so', async () => {
  serve({ journal_follows: servesFollows(['p']), detections: rowOf(range(0, 120, (n) => voice(n, `Bird ${n % 60}`))) });
  const { items, mayMiss } = await todayFeed(USER);
  expect(items).toHaveLength(50);
  expect(items[0]).toMatchObject({ species: 'Bird 0', count: 2, atLeast: false });
  expect(mayMiss).toBe(true);
});

const PLACES = range(0, 150, (n) => `p${String(n).padStart(3, '0')}`);

test('many follows are asked for in parts, and make one list', async () => {
  const asked = serve({
    journal_follows: servesFollows(PLACES),
    detections: (url) => answer(url.searchParams.get('node_id')!.includes('p000') ? [{ ...voice(5), node_id: 'p000' }] : [{ ...voice(1), node_id: 'p149' }]),
  });
  const { items } = await todayFeed(USER);
  const parts = asked.filter(({ pathname }) => pathname.endsWith('/detections'));
  expect(parts.map(({ searchParams }) => searchParams.get('node_id')!.split(',').length)).toEqual([100, 50]);
  expect(items.map((item) => item.kind === 'heard' && item.placeName)).toEqual(['Place p149', 'Place p000']);
});

test('past where one part was cut off, nothing of the others is shown', async () => {
  serve({
    journal_follows: servesFollows(PLACES),
    detections: (url) =>
      url.searchParams.get('node_id')!.includes('p000')
        ? rowOf(range(0, 9_000, (n) => ({ ...voice(n), node_id: 'p000' })))(url)
        : answer([{ ...voice(4_999), node_id: 'p148' }, { ...voice(6_000), node_id: 'p149' }]),
  });
  const { items, mayMiss } = await todayFeed(USER);
  expect(items.map((item) => item.kind === 'heard' && [item.placeId, item.atLeast])).toEqual([['p000', true], ['p148', false]]);
  expect(mayMiss).toBe(true);
});

test('a place unfollowed during the read makes it skip no other', async () => {
  const places = PLACES.slice(0, 101);
  serve({
    journal_follows: (url) => servesFollows(places)(url),
    detections: (url) => {
      if (!url.searchParams.get('node_id')!.includes('p100')) {
        places.shift();
        return answer([]);
      }
      return answer([{ ...voice(1), node_id: 'p100' }]);
    },
  });
  expect((await todayFeed(USER)).items).toHaveLength(1);
});

test('a failed read of the follows is neither an empty feed nor everyone\'s', async () => {
  serve({ journal_follows: () => answer({ message: 'no' }, 500) });
  await expect(todayFeed(USER)).rejects.toMatchObject({ problem: 'refused' });
});
