/**
 * @jest-environment node
 */
// The Today feed (src/data/today.ts), through the app's own client, against the seeded local
// stack (contract entry 7).
import { randomUUID } from 'crypto';

import { claimHandle } from '../../src/data/listener';
import { followPlace } from '../../src/data/place';
import { type FeedItem, todayFeed } from '../../src/data/today';
import { supabase } from '../../src/lib/supabase';
import { resetListens, SEEDED_LISTEN_IDS, seededAt, serviceClient, signInWithEmailOtp, supabaseUrl, TEST_EMAIL } from './stack';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

jest.setTimeout(30_000);

const WASH = '20000000-0000-4000-8000-000000000001';
const MESA = '20000000-0000-4000-8000-000000000002';
const TEST_USER = '10000000-0000-4000-8000-000000000001';
const OTHER_USER = '10000000-0000-4000-8000-000000000002';
const WREN = { common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.8 };
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const keys = (items: FeedItem[]) => items.map(({ key }) => key);
const seededListens = SEEDED_LISTEN_IDS.slice(0, 6).map((id) => `listen ${id}`);

/** What a test added, to remove after it. */
const voices: string[] = [];
const sessions: string[] = [];
const newUsers: string[] = [];

/** A detection at Cottonwood Wash, now unless `over` says otherwise. Returns its id. */
async function hear(species_name: string, over: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await serviceClient()
    .from('detections')
    .insert({ node_id: WASH, species_name, raw_label: species_name, confidence: 0.8, detected_at: new Date().toISOString(), ...over })
    .select('id')
    .single();
  if (error) throw error;
  voices.push(data.id);
  return data.id;
}

/** A posted Listen, unless `over` says otherwise. */
async function addListen(over: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const { error } = await serviceClient().from('mobile_detections').insert({
    id,
    user_id: OTHER_USER,
    detected_at: new Date().toISOString(),
    lat: 29.25,
    lon: -103.25,
    status: 'complete',
    published: true,
    species: [WREN],
    device_info: { tz_offset: 300 },
    ...over,
  });
  if (error) throw error;
  return `listen ${id}`;
}

/** An outing as the portal posts it: a published session, whose recordings stay unpublished. */
async function addSession(started_at: string, recordings: number): Promise<string> {
  const id = randomUUID();
  const { error } = await serviceClient()
    .from('listen_sessions')
    .insert({ id, user_id: OTHER_USER, started_at, lat: 29.25, lon: -103.25, published: true });
  if (error) throw error;
  sessions.push(id);
  for (let i = 0; i < recordings; i++) await addListen({ session_id: id, published: false, detected_at: started_at });
  return `session ${id}`;
}

beforeAll(async () => {
  supabaseUrl();
  await resetListens();
});
afterEach(async () => {
  await supabase.auth.signOut({ scope: 'local' });
  await resetListens();
  const admin = serviceClient();
  for (const [table, ids] of [['listen_sessions', sessions], ['detections', voices]] as const) {
    if (!ids.length) continue;
    const { error } = await admin.from(table).delete().in('id', ids.splice(0));
    if (error) throw error;
  }
  for (const id of newUsers.splice(0)) await admin.auth.admin.deleteUser(id);
});
afterAll(() => supabase.auth.stopAutoRefresh());

describe('signed in', () => {
  /** What the seed has at Cottonwood Wash, in any order: near midnight in UTC its times can be equal. */
  const seeded = (over: Record<string, number> = {}) =>
    Object.entries({ 'Cactus Wren': 4, Verdin: 2, 'Vermilion Flycatcher': 1, ...over }).sort();
  const counts = (items: FeedItem[]) =>
    items.flatMap((item) => (item.kind === 'heard' && item.placeId === WASH ? [[item.species, item.count]] : [])).sort();
  const isNewestFirst = (items: FeedItem[]) => {
    const times = items.map(({ at }) => Date.parse(at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
  };

  test('followed place items only', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    const feed = await todayFeed(user.id);
    expect(feed).toMatchObject({ of: 'followed', end: true, mayMiss: false, missing: null });
    // Its 7 detections, as 3 rows. Nothing from Mesa Trail post, which they do not follow.
    expect(feed.items).toHaveLength(3);
    expect(counts(feed.items)).toEqual(seeded());
    isNewestFirst(feed.items);
    // Nothing about where, or how sure.
    expect(feed.items[0]).toEqual({
      kind: 'heard',
      key: expect.any(String),
      at: expect.any(String),
      species: expect.any(String),
      placeId: WASH,
      placeName: 'Cottonwood Wash',
      count: expect.any(Number),
      atLeast: false,
    });
  });

  test('what the portal does not show is not counted, an unchecked voice is, and so is one within 7 days', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    // The seeded species have no eBird code, so the stack's range gate refuses none of them by itself.
    const gate = async (id: string, range_status: string) => {
      const { data, error } = await serviceClient().from('detections').update({ range_status }).eq('id', id).select('range_status');
      expect([error, data]).toEqual([null, [{ range_status }]]);
    };
    await hear('Dog');
    await hear('Cactus Wren', { confidence: 0.29 });
    await gate(await hear('Mountain Chickadee'), 'quarantined');
    await hear('Verdin', { detected_at: daysAgo(7.1) });
    await gate(await hear('Verdin', { confidence: 0.3 }), 'unchecked');
    await hear('Verdin', { detected_at: daysAgo(6.9) });
    expect(counts((await todayFeed(user.id)).items)).toEqual(seeded({ Verdin: 4 }));
  });

  test('a count goes past one page of the server', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    const row = { node_id: WASH, species_name: 'Canyon Towhee', raw_label: 'Canyon Towhee', confidence: 0.8, detected_at: new Date().toISOString() };
    try {
      const { error } = await serviceClient().from('detections').insert(Array.from({ length: 1_010 }, () => row));
      if (error) throw error;
      const { items, mayMiss } = await todayFeed(user.id);
      expect(counts(items)).toEqual(seeded({ 'Canyon Towhee': 1_010 }));
      expect(items[0]).toMatchObject({ species: 'Canyon Towhee', atLeast: false });
      expect(mayMiss).toBe(false);
    } finally {
      const gone = await serviceClient().from('detections').delete().eq('node_id', WASH).eq('species_name', 'Canyon Towhee');
      if (gone.error) throw gone.error;
    }
  });

  test("someone who follows nothing sees everyone's Listens, and after a first follow that place", async () => {
    const { user } = await signInWithEmailOtp(`new-${Date.now()}@example.invalid`, supabase);
    newUsers.push(user.id);
    const feed = await todayFeed(user.id);
    expect(feed).toEqual(await todayFeed(null));
    expect(feed.of).toBe('everyone');
    expect(keys(feed.items)).toEqual(seededListens);
    await claimHandle(user.id, 'nb' + Date.now().toString(36));
    await followPlace(MESA, user.id);
    const followed = await todayFeed(user.id);
    expect(followed.of).toBe('followed');
    expect(followed.items).toEqual([expect.objectContaining({ species: 'Verdin', placeName: 'Mesa Trail post', count: 1 })]);
  });

  test("another account's follows are not read", async () => {
    const { user } = await signInWithEmailOtp(`new-${Date.now()}@example.invalid`, supabase);
    newUsers.push(user.id);
    expect((await todayFeed(TEST_USER)).of).toBe('everyone');
  });

  test('the same species at two followed places is two rows', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    const admin = serviceClient();
    try {
      const { error } = await admin.from('journal_follows').insert({ follower_id: user.id, node_id: MESA });
      if (error) throw error;
      const { items } = await todayFeed(user.id);
      expect(items).toHaveLength(4);
      expect(counts(items)).toEqual(seeded());
      expect(items.filter((item) => item.kind === 'heard' && item.placeId === MESA)).toEqual([
        expect.objectContaining({ species: 'Verdin', placeName: 'Mesa Trail post', count: 1 }),
      ]);
      isNewestFirst(items);
    } finally {
      await admin.from('journal_follows').delete().eq('node_id', MESA);
    }
  });
});

describe('signed out', () => {
  test('signed out sees recent public items', async () => {
    const feed = await todayFeed(null);
    expect(feed).toMatchObject({ end: true, mayMiss: false, missing: null });
    expect(keys(feed.items)).toEqual(seededListens);
    // Its rounded position is public, but the feed has no use for it.
    expect(feed.items[0]).toEqual({
      kind: 'listen',
      key: seededListens[0],
      at: expect.any(String),
      spots: 1,
      voices: ['Cactus Wren'],
      handle: 'fieldtest',
    });
  });

  test('an outing from the portal is in it once, by time, and so is a Listen older than the map shows', async () => {
    // Halfway between the second and the third, however long ago the stack was seeded.
    const [second, third] = await Promise.all(SEEDED_LISTEN_IDS.slice(1, 3).map(seededAt));
    const outing = await addSession(new Date((second + third) / 2).toISOString(), 2);
    const old = await addListen({ detected_at: daysAgo(400) });
    // Drafts, and what no one could name, are not.
    await addListen({ published: false });
    await addListen({ species: [{ ...WREN, confidence: 0.29 }] });
    await addListen({ species: [{ ...WREN, common_name: 'Dog' }] });
    const { items } = await todayFeed(null);
    expect(keys(items)).toEqual([...seededListens.slice(0, 2), outing, ...seededListens.slice(2), old]);
    expect(items[2]).toMatchObject({ kind: 'listen', spots: 2, handle: null });
  });
});

test('feed ends', async () => {
  expect((await todayFeed(null)).end).toBe(true);
});
