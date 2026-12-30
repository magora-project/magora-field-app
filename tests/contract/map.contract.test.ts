/**
 * @jest-environment node
 */
// The map's reads (src/data/map.ts), signed out, through the app's own client, against
// the seeded local stack (contract entry 7 and the public view in entry 5).
import { randomUUID } from 'crypto';

import { nearbyNodes, recentPublicListens, recentPublicSessions } from '../../src/data/map';
import { type BBox, WORLD } from '../../src/lib/geo';
import { supabase } from '../../src/lib/supabase';
import { resetListens, SEEDED_LISTEN_IDS, serviceClient, supabaseUrl } from './stack';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

jest.setTimeout(30_000);

const OTHER_USER = '10000000-0000-4000-8000-000000000002';
const BIG_BEND: BBox = { south: 28.9, west: -103.8, north: 29.7, east: -102.8 };
const COLORADO: BBox = { south: 39, west: -106, north: 40, east: -105 };
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id).sort();
const seeded = (...numbers: number[]) => numbers.map((n) => SEEDED_LISTEN_IDS[n - 1]);

/** A row the public view shows, unless `over` says otherwise. Returns its id. */
async function addListen(over: Record<string, unknown>): Promise<string> {
  const id = randomUUID();
  const { error } = await serviceClient().from('mobile_detections').insert({
    id,
    user_id: OTHER_USER,
    detected_at: new Date().toISOString(),
    lat: 29.25,
    lon: -103.25,
    status: 'complete',
    published: true,
    species: [{ common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.8 }],
    device_info: { tz_offset: 300 },
    ...over,
  });
  if (error) throw error;
  return id;
}

/** Sessions the current test made. The seed has none. */
const sessions: string[] = [];

/** An outing as the portal posts it: a published session, whose recordings stay unpublished. */
async function addSession(over: Record<string, unknown> = {}, captures: Record<string, unknown>[] = [{}]): Promise<string> {
  const id = randomUUID();
  const { error } = await serviceClient().from('listen_sessions').insert({
    id,
    user_id: OTHER_USER,
    started_at: daysAgo(1),
    lat: 29.2512345,
    lon: -103.2498765,
    published: true,
    ...over,
  });
  if (error) throw error;
  sessions.push(id);
  for (const capture of captures) await addListen({ session_id: id, published: false, ...capture });
  return id;
}

beforeAll(async () => {
  supabaseUrl();
  await resetListens();
  // Everything below must work without an account.
  expect((await supabase.auth.getSession()).data.session).toBeNull();
});
afterEach(async () => {
  await resetListens();
  if (sessions.length) {
    const { error } = await serviceClient().from('listen_sessions').delete().in('id', sessions.splice(0));
    if (error) throw error;
  }
});
afterAll(() => supabase.auth.stopAutoRefresh());

test('seeded nodes and listens are returned for the Big Bend bbox', async () => {
  const nodes = await nearbyNodes(BIG_BEND);
  expect(nodes.map(({ name }) => name).sort()).toEqual(['Cottonwood Wash', 'Mesa Trail post']);
  // Seeded Listens 5 and 6 are in Colorado, and 7 is an unpublished draft in the box.
  expect(ids(await recentPublicListens(BIG_BEND, daysAgo(30)))).toEqual(seeded(1, 2, 3, 4));
});

test('a node carries what the map shows of it, and not who owns it', async () => {
  const [post] = await nearbyNodes(COLORADO);
  expect(post).toEqual({
    id: '20000000-0000-4000-8000-000000000003',
    name: 'Spruce Gulch post',
    habitat_type: 'Alpine',
    elevation_m: 9800,
    elevation_unit: 'ft',
    is_active: true,
    lat: 39.63,
    lon: -105.59,
  });
});

test('Listens older than sinceIso are left out, and the newest is first', async () => {
  const rows = await recentPublicListens(BIG_BEND, daysAgo(2.5));
  expect(rows.map(({ id }) => id)).toEqual(seeded(1, 2));
});

test('a Listen has only its rounded public position', async () => {
  const [newest] = await recentPublicListens(BIG_BEND, daysAgo(1.5));
  expect(newest).toMatchObject({ lat: 29.248, lon: -103.251, listener_handle: 'fieldtest' });
  expect(Object.keys(newest).sort()).toEqual(['detected_at', 'id', 'lat', 'listener_handle', 'lon', 'species']);
});

test('drafts and Listens still being heard never come back', async () => {
  await addListen({ published: false });
  await addListen({ status: 'pending' });
  const shown = await addListen({});
  expect(ids(await recentPublicListens(BIG_BEND, daysAgo(0.5)))).toEqual([shown]);
});

test('a session posted from the portal is returned for its box and time, and no other session is', async () => {
  const posted = await addSession();
  await addSession({ published: false });
  await addSession({ lat: 39.6, lon: -105.6 });
  await addSession({ started_at: daysAgo(31) });
  await addSession({ lat: null, lon: null });
  // Nothing has been heard in it yet.
  await addSession({}, [{ status: 'pending' }]);
  expect(ids(await recentPublicSessions(BIG_BEND, daysAgo(30)))).toEqual([posted]);
});

test('a session has its rounded position, and the voices of all its recordings', async () => {
  const wren = { common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.8 };
  const verdin = { common_name: 'Verdin', scientific_name: 'Auriparus flaviceps', confidence: 0.6 };
  await addSession({}, [{ species: [wren] }, { species: [verdin, { ...wren, confidence: 0.5 }] }]);
  const [session] = await recentPublicSessions(BIG_BEND, daysAgo(30));
  expect(session).toEqual({
    id: expect.any(String),
    started_at: expect.any(String),
    lat: 29.251,
    lon: -103.25,
    species: [wren, verdin],
    listener_handle: null,
    capture_count: 2,
  });
});

test('sessions come newest first, on both sides of the antimeridian', async () => {
  const older = await addSession({ lat: -17, lon: 179.5, started_at: daysAgo(3) });
  const newer = await addSession({ lat: -17, lon: -179.5, started_at: daysAgo(2) });
  await addSession({ lat: -17, lon: 0 });
  const rows = await recentPublicSessions({ south: -20, west: 178, north: -15, east: -178 }, daysAgo(30));
  expect(rows.map(({ id }) => id)).toEqual([newer, older]);
});

test('a recording posted in a session is not also a Listen of its own', async () => {
  await addSession({}, [{}, {}]);
  expect(ids(await recentPublicListens(BIG_BEND, daysAgo(30)))).toEqual(seeded(1, 2, 3, 4));
  expect(await recentPublicSessions(BIG_BEND, daysAgo(30))).toHaveLength(1);
});

test('a node that is offline is listed, and one never plausibly heard is not', async () => {
  const admin = serviceClient();
  const silent = randomUUID();
  const cottonwood = '20000000-0000-4000-8000-000000000001';
  try {
    const made = await admin.from('nodes').insert({ id: silent, name: 'Silent post', location: 'SRID=4326;POINT(-103.25 29.25)' });
    if (made.error) throw made.error;
    // Heard only a bird that does not belong there, so the range gate does not pass it.
    const heard = await admin.from('detections').insert({
      node_id: silent,
      species_id: '40000000-0000-4000-8000-000000000006',
      species_name: "Steller's Jay",
      raw_label: "Cyanocitta stelleri_Steller's Jay",
      confidence: 0.9,
      detected_at: new Date().toISOString(),
    }).select('range_status').single();
    if (heard.error) throw heard.error;
    expect(heard.data.range_status).not.toBe('plausible');
    const off = await admin.from('nodes').update({ is_active: false }).eq('id', cottonwood);
    if (off.error) throw off.error;
    const nodes = await nearbyNodes(BIG_BEND);
    expect(nodes.map(({ name, is_active }) => [name, is_active]).sort()).toEqual([
      ['Cottonwood Wash', false],
      ['Mesa Trail post', true],
    ]);
  } finally {
    await admin.from('nodes').update({ is_active: true }).eq('id', cottonwood);
    await admin.from('detections').delete().eq('node_id', silent);
    await admin.from('nodes').delete().eq('id', silent);
  }
});

test('a box across the antimeridian returns both sides and nothing between', async () => {
  const west = await addListen({ lat: -17, lon: 179.5 });
  const east = await addListen({ lat: -17, lon: -179.5 });
  await addListen({ lat: -17, lon: 0 });
  await addListen({ lat: 10, lon: 179.5 });
  const fiji: BBox = { south: -20, west: 178, north: -15, east: -178 };
  expect(ids(await recentPublicListens(fiji, daysAgo(1)))).toEqual([west, east].sort());
});

test('the whole world returns every place and Listen', async () => {
  expect(await nearbyNodes(WORLD)).toHaveLength(3);
  expect(ids(await recentPublicListens(WORLD, daysAgo(30)))).toEqual(seeded(1, 2, 3, 4, 5, 6));
});
