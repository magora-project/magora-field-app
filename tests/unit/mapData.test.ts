// The map's reads where the contract tests cannot reach: more rows than one answer
// holds, and answers that are errors or never come. The Supabase client is real.
import { createClient } from '@supabase/supabase-js';

import { LISTEN_LIMIT, listedNodes, recentPublicListens, recentPublicSessions } from '../../src/data/map';
import { WORLD } from '../../src/lib/geo';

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
const node = (n: number) => ({ id: `n${n}`, name: `Post ${n}`, location: { coordinates: [0, 0] }, detections: [{ id: 'd' }] });
const nodes = (from: number, count: number) => Array.from({ length: count }, (_, i) => node(from + i));
const asked = (call: number) => new URL(mockFetch.mock.calls[call][0]);

beforeEach(() => mockFetch.mockReset());
afterEach(() => jest.useRealTimers());

test('places are read a page at a time until one comes back short', async () => {
  mockFetch.mockResolvedValueOnce(answer(nodes(0, 1_000))).mockResolvedValueOnce(answer(nodes(1_000, 2)));
  const all = await listedNodes();
  expect(all).toHaveLength(1_002);
  expect(all[1_001]).toEqual({ id: 'n1001', name: 'Post 1001', lat: 0, lon: 0 });
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect([0, 1].map((call) => asked(call).searchParams.get('offset'))).toEqual(['0', '1000']);
  expect(asked(0).searchParams.get('order')).toBe('id.asc');
});

test('a page that fails fails the read, rather than giving some places as all', async () => {
  mockFetch.mockResolvedValueOnce(answer(nodes(0, 1_000))).mockResolvedValueOnce(answer({ message: 'no' }, 500));
  await expect(listedNodes()).rejects.toMatchObject({ problem: 'refused' });
});

test('a place without a usable location is left out', async () => {
  mockFetch.mockResolvedValueOnce(answer([node(1), { ...node(2), location: null }]));
  expect((await listedNodes()).map(({ id }) => id)).toEqual(['n1']);
});

test('no more than the contract number of Listens is asked for, from the public view', async () => {
  mockFetch.mockResolvedValueOnce(answer([]));
  await recentPublicListens(WORLD, '2026-12-01T00:00:00.000Z');
  expect(asked(0).pathname).toBe('/rest/v1/public_mobile_detections');
  expect(asked(0).searchParams.get('limit')).toBe(String(LISTEN_LIMIT));
});

test('sessions are asked for in the same way, from their own public view', async () => {
  mockFetch.mockResolvedValueOnce(answer([]));
  await recentPublicSessions(WORLD, '2026-12-01T00:00:00.000Z');
  const { pathname, searchParams } = asked(0);
  expect(pathname).toBe('/rest/v1/public_listen_sessions');
  expect(searchParams.get('select')).toBe('id,started_at,lat,lon,species,listener_handle,capture_count');
  expect(searchParams.get('started_at')).toBe('gte.2026-12-01T00:00:00.000Z');
  expect(searchParams.get('order')).toBe('started_at.desc');
  expect(searchParams.get('limit')).toBe(String(LISTEN_LIMIT));
});

test('no connection is not the same as an error answer, and neither is tried again', async () => {
  mockFetch.mockRejectedValueOnce(new TypeError('Network request failed'));
  await expect(recentPublicListens(WORLD, '')).rejects.toMatchObject({ problem: 'unreachable' });
  mockFetch.mockResolvedValueOnce(answer({ message: 'no' }, 503));
  await expect(recentPublicListens(WORLD, '')).rejects.toMatchObject({ problem: 'refused' });
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

test('a read that never answers ends, and its request is dropped', async () => {
  jest.useFakeTimers();
  mockFetch.mockReturnValue(new Promise(() => {}));
  const read = expect(recentPublicListens(WORLD, '')).rejects.toMatchObject({ problem: 'unreachable' });
  await jest.advanceTimersByTimeAsync(15_000);
  await read;
  expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true);
});

test('a read cancelled before it starts sends nothing', async () => {
  const cancel = new AbortController();
  cancel.abort();
  await expect(listedNodes(cancel.signal)).rejects.toMatchObject({ problem: 'unreachable' });
  expect(mockFetch).not.toHaveBeenCalled();
});

test('a cancelled read drops its request', async () => {
  mockFetch.mockReturnValue(new Promise(() => {}));
  const cancel = new AbortController();
  const read = expect(listedNodes(cancel.signal)).rejects.toMatchObject({ problem: 'unreachable' });
  await new Promise((resolve) => setTimeout(resolve));
  cancel.abort();
  await read;
  expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true);
});
