/**
 * @jest-environment node
 */
// The Today feed (src/data/today.ts), through the app's own client, against the seeded local
// stack (contract entry 7).
import { randomUUID } from 'crypto';

import { type FeedItem, todayFeed } from '../../src/data/today';
import { supabase } from '../../src/lib/supabase';
import { resetListens, SEEDED_LISTEN_IDS, serviceClient, signInWithEmailOtp, supabaseUrl, TEST_EMAIL } from './stack';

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

/** A detection at Cottonwood Wash, now unless `over` says otherwise. Returns its key in the feed. */
async function hear(species_name: string, over: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await serviceClient()
    .from('detections')
    .insert({ node_id: WASH, species_name, raw_label: species_name, confidence: 0.8, detected_at: new Date().toISOString(), ...over })
    .select('id')
    .single();
  if (error) throw error;
  voices.push(data.id);
  return `heard ${data.id}`;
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
  test('followed place items only', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    const feed = await todayFeed(user.id);
    expect(feed).toMatchObject({ end: true, mayMiss: false, missing: null });
    const heard = feed.items.map((item) => (item.kind === 'heard' ? [item.placeId, item.placeName, item.species] : item));
    // The seed's minutes: newest first. Nothing from Mesa Trail post, which they do not follow.
    expect(heard).toEqual(
      ['Cactus Wren', 'Verdin', 'Cactus Wren', 'Vermilion Flycatcher', 'Cactus Wren', 'Verdin', 'Cactus Wren'].map((species) => [
        WASH,
        'Cottonwood Wash',
        species,
      ]),
    );
    // Nothing about where, or how sure.
    expect(Object.keys(feed.items[0]).sort()).toEqual(['at', 'key', 'kind', 'placeId', 'placeName', 'species']);
  });

  test('what the portal does not show is left out, an unchecked voice is not, and nor is one within 7 days', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    // The seeded species have no eBird code, so the stack's range gate refuses none of them by itself.
    const gate = async (key: string, range_status: string) => {
      const { data, error } = await serviceClient().from('detections').update({ range_status }).eq('id', key.slice('heard '.length)).select('range_status');
      expect([error, data]).toEqual([null, [{ range_status }]]);
      return key;
    };
    const hidden = [
      await hear('Dog'),
      await hear('Cactus Wren', { confidence: 0.29 }),
      await gate(await hear('Mountain Chickadee'), 'quarantined'),
      await hear('Verdin', { detected_at: daysAgo(7.1) }),
    ];
    const shown = [await gate(await hear('Verdin', { confidence: 0.3 }), 'unchecked'), await hear('Verdin', { detected_at: daysAgo(6.9) })];
    const { items } = await todayFeed(user.id);
    expect(items).toHaveLength(9);
    expect(keys(items)).toEqual(expect.arrayContaining(shown));
    for (const key of hidden) expect(keys(items)).not.toContain(key);
  });

  test('more than 50 voices are cut off, and it says so', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    for (let i = 0; i < 50; i++) await hear('Canyon Towhee');
    const { items, mayMiss, end } = await todayFeed(user.id);
    expect([items.length, mayMiss, end]).toEqual([50, true, true]);
    expect(new Set(items.map((item) => item.kind === 'heard' && item.species))).toEqual(new Set(['Canyon Towhee']));
  });

  test('someone who follows nothing has an empty feed that ends', async () => {
    const { user } = await signInWithEmailOtp(`new-${Date.now()}@example.invalid`, supabase);
    newUsers.push(user.id);
    expect(await todayFeed(user.id)).toEqual({ items: [], end: true, mayMiss: false, missing: null });
  });

  test("another account's follows are not read", async () => {
    const { user } = await signInWithEmailOtp(`new-${Date.now()}@example.invalid`, supabase);
    newUsers.push(user.id);
    expect((await todayFeed(TEST_USER)).items).toEqual([]);
  });

  test('two followed places come as one list, each voice with its own place', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    const admin = serviceClient();
    try {
      const { error } = await admin.from('journal_follows').insert({ follower_id: user.id, node_id: MESA });
      if (error) throw error;
      const { items } = await todayFeed(user.id);
      expect(items).toHaveLength(8);
      expect(items.filter((item) => item.kind === 'heard' && item.placeId === MESA)).toEqual([
        expect.objectContaining({ species: 'Verdin', placeName: 'Mesa Trail post' }),
      ]);
      const times = items.map(({ at }) => Date.parse(at));
      expect(times).toEqual([...times].sort((a, b) => b - a));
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
    const outing = await addSession(daysAgo(2.5), 2);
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
