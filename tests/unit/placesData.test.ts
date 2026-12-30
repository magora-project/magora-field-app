// The read of followed places where the contract tests cannot reach: more rows than one answer
// holds, and answers that are errors. The Supabase client is real.
import { createClient } from '@supabase/supabase-js';

import { followedPlaces } from '../../src/data/places';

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

const answer = (rows: unknown, status = 200) => new Response(JSON.stringify(rows), { status });
const place = (n: number) => ({ id: `n${n}`, name: `Post ${n}`, is_active: true });
const rows = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ ...place(from + i), journal_follows: [{ follower_id: 'ana' }] }));
const asked = (call: number) => new URL(mockFetch.mock.calls[call][0]);

beforeEach(() => mockFetch.mockReset());

test('a list longer than one page is read whole', async () => {
  mockFetch.mockResolvedValueOnce(answer(rows(0, 1_000))).mockResolvedValueOnce(answer(rows(1_000, 2)));
  const all = await followedPlaces('ana');
  expect(all).toHaveLength(1_002);
  // Without who follows it.
  expect(all[1_001]).toEqual(place(1_001));
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect([0, 1].map((call) => asked(call).searchParams.get('offset'))).toEqual(['0', '1000']);
});

test('it asks for the follows of one account, by name, and not for the owner or the position', async () => {
  mockFetch.mockResolvedValueOnce(answer([]));
  expect(await followedPlaces('ana')).toEqual([]);
  const { pathname, searchParams } = asked(0);
  expect(pathname).toBe('/rest/v1/nodes');
  expect(searchParams.get('select')).toBe('id,name,habitat_type,elevation_m,elevation_unit,is_active,journal_follows!inner(follower_id)');
  expect(searchParams.get('journal_follows.follower_id')).toBe('eq.ana');
  expect(searchParams.get('order')).toBe('name.asc,id.asc');
});

test('a place that moved to the next page during the read is listed once', async () => {
  mockFetch.mockResolvedValueOnce(answer(rows(0, 1_000))).mockResolvedValueOnce(answer(rows(999, 2)));
  const ids = (await followedPlaces('ana')).map(({ id }) => id);
  expect(ids).toHaveLength(1_001);
  expect(new Set(ids).size).toBe(1_001);
});

test('a page that fails fails the read, rather than giving some places as all', async () => {
  mockFetch.mockResolvedValueOnce(answer(rows(0, 1_000))).mockResolvedValueOnce(answer({ message: 'no' }, 500));
  await expect(followedPlaces('ana')).rejects.toMatchObject({ problem: 'refused' });
});

test('a cancelled read sends nothing', async () => {
  const cancel = new AbortController();
  cancel.abort();
  await expect(followedPlaces('ana', cancel.signal)).rejects.toMatchObject({ problem: 'unreachable' });
  expect(mockFetch).not.toHaveBeenCalled();
});
