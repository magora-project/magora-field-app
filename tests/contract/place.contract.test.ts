/**
 * @jest-environment node
 */
// A place and following it (src/data/place.ts, src/data/listener.ts), through the app's own
// client, against the seeded local stack (contract entry 7).
//
// The seed's "today" is the stack's day in UTC, and the app's is this machine's, so these
// counts need a stack started today.
import { claimHandle, myListener, validateHandle } from '../../src/data/listener';
import { followPlace, isFollowing, placeNotice, unfollowPlace } from '../../src/data/place';
import { supabase } from '../../src/lib/supabase';
import { serviceClient, signInWithEmailOtp, supabaseUrl, TEST_EMAIL } from './stack';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

jest.setTimeout(30_000);

const WASH = '20000000-0000-4000-8000-000000000001';
const MESA = '20000000-0000-4000-8000-000000000002';
const NO_PLACE = '20000000-0000-4000-8000-0000000000ff';
const TEST_USER = '10000000-0000-4000-8000-000000000001';
const OTHER_USER = '10000000-0000-4000-8000-000000000002';
const SEEDED = [
  { species: 'Cactus Wren', count: 4 },
  { species: 'Verdin', count: 2 },
  { species: 'Vermilion Flycatcher', count: 1 },
];

/** What a test added, to remove after it. */
const added: string[] = [];
const newUsers: string[] = [];

/** A detection at Cottonwood Wash, now unless `over` says otherwise. Returns its id. */
async function hear(species_name: string, over: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await serviceClient()
    .from('detections')
    .insert({ node_id: WASH, species_name, raw_label: species_name, confidence: 0.8, detected_at: new Date().toISOString(), ...over })
    .select('id')
    .single();
  if (error) throw error;
  added.push(data.id);
  return data.id;
}

async function signInNewUser(): Promise<string> {
  const { user } = await signInWithEmailOtp(`new-${Date.now()}@example.invalid`, supabase);
  newUsers.push(user.id);
  return user.id;
}
const newHandle = () => 'nb' + Date.now().toString(36);

beforeAll(() => {
  supabaseUrl();
});
afterEach(async () => {
  await supabase.auth.signOut({ scope: 'local' });
  const admin = serviceClient();
  if (added.length) {
    const { error } = await admin.from('detections').delete().in('id', added.splice(0));
    if (error) throw error;
  }
  // The profile and the follows go with the account.
  for (const id of newUsers.splice(0)) await admin.auth.admin.deleteUser(id);
  const { error } = await admin.from('journal_follows').delete().eq('node_id', MESA);
  if (error) throw error;
});
afterAll(() => supabase.auth.stopAutoRefresh());

describe('a place, signed out', () => {
  test('Cottonwood Wash notice lists seeded species', async () => {
    const { node, heardToday, recentDetections } = await placeNotice(WASH);
    expect(heardToday).toEqual(SEEDED);
    expect(recentDetections).toHaveLength(7);
    // Newest first.
    expect(recentDetections.slice(0, 3).map(({ species }) => species)).toEqual(['Cactus Wren', 'Verdin', 'Cactus Wren']);
    // Not its owner, nor its position.
    expect(node).toEqual({
      id: WASH,
      name: 'Cottonwood Wash',
      habitat_type: 'Riparian',
      elevation_m: 2200,
      elevation_unit: 'ft',
      is_active: true,
    });
    expect(Object.keys(recentDetections[0]).sort()).toEqual(['detected_at', 'id', 'species']);
  });

  test('heardToday counts only today', async () => {
    const old = await hear('Cactus Wren', { detected_at: new Date(Date.now() - 2 * 86_400_000).toISOString() });
    const { heardToday, recentDetections } = await placeNotice(WASH);
    expect(heardToday).toEqual(SEEDED);
    expect(recentDetections.map(({ id }) => id)).toContain(old);
  });

  test('what the portal does not show is in neither list, and an unchecked voice is in both', async () => {
    // The seeded species have no eBird code, so the stack's range gate refuses none of them by itself.
    const gate = async (id: string, range_status: string) => {
      const { data, error } = await serviceClient().from('detections').update({ range_status }).eq('id', id).select('range_status');
      expect([error, data]).toEqual([null, [{ range_status }]]);
      return id;
    };
    const hidden = [
      await hear('Dog'),
      await hear('Cactus Wren', { confidence: 0.29 }),
      await gate(await hear('Mountain Chickadee'), 'quarantined'),
    ];
    const unchecked = await gate(await hear('Verdin', { confidence: 0.3 }), 'unchecked');

    const { heardToday, recentDetections } = await placeNotice(WASH);
    expect(heardToday).toEqual([SEEDED[0], { species: 'Verdin', count: 3 }, SEEDED[2]]);
    const shown = recentDetections.map(({ id }) => id);
    expect(shown).toContain(unchecked);
    for (const id of hidden) expect(shown).not.toContain(id);
  });

  test('today has no limit of 30', async () => {
    for (let i = 0; i < 31; i++) await hear('Canyon Towhee');
    const { heardToday, recentDetections } = await placeNotice(WASH);
    expect(heardToday[0]).toEqual({ species: 'Canyon Towhee', count: 31 });
    expect(recentDetections).toHaveLength(30);
  });

  test('a place that does not exist, and an id that is not one, are not server errors', async () => {
    await expect(placeNotice(NO_PLACE)).rejects.toMatchObject({ name: 'NoPlaceError' });
    await expect(placeNotice('nope')).rejects.toMatchObject({ name: 'NoPlaceError' });
  });
});

describe('following', () => {
  test('follow then unfollow round-trips for the test user', async () => {
    const { user } = await signInWithEmailOtp(TEST_EMAIL, supabase);
    expect(await myListener(user.id)).toEqual({ id: TEST_USER, handle: 'fieldtest' });
    expect(await isFollowing(MESA, user.id)).toBe(false);
    await followPlace(MESA, user.id);
    expect(await isFollowing(MESA, user.id)).toBe(true);
    // Again is already following, not an error, and not a second follow.
    await followPlace(MESA, user.id);
    const { data } = await serviceClient().from('journal_follows').select('follower_id').eq('node_id', MESA);
    expect(data).toEqual([{ follower_id: TEST_USER }]);
    await unfollowPlace(MESA, user.id);
    await unfollowPlace(MESA, user.id);
    expect(await isFollowing(MESA, user.id)).toBe(false);
    // The seeded follow is another place's.
    expect(await isFollowing(WASH, user.id)).toBe(true);
  });

  test('a new user is asked for a handle before following', async () => {
    const uid = await signInNewUser();
    expect(await myListener(uid)).toBeNull();
    // What would happen without one.
    await expect(followPlace(WASH, uid)).rejects.toMatchObject({ code: '23503' });
    const handle = newHandle();
    expect(await claimHandle(uid, handle)).toEqual({ id: uid, handle });
    expect(await myListener(uid)).toEqual({ id: uid, handle });
    await followPlace(WASH, uid);
    expect(await isFollowing(WASH, uid)).toBe(true);
    // A follow is not public by itself.
    const { data } = await serviceClient().from('listeners').select('follows_public, display_name').eq('id', uid).single();
    expect(data).toEqual({ follows_public: false, display_name: null });
    const { data: followers } = await serviceClient().from('public_journal_followers').select('handle').eq('handle', handle);
    expect(followers).toEqual([]);
  });

  test('a handle someone has, and one the server does not allow, are refused by code', async () => {
    const uid = await signInNewUser();
    await expect(claimHandle(uid, 'fieldtest')).rejects.toMatchObject({ code: '23505' });
    await expect(claimHandle(uid, 'admin')).rejects.toMatchObject({ code: '23514' });
    expect(await myListener(uid)).toBeNull();
  });

  test('another account can neither be followed for nor claimed for', async () => {
    const uid = await signInNewUser();
    await claimHandle(uid, newHandle());
    await expect(followPlace(MESA, TEST_USER)).rejects.toMatchObject({ code: '42501' });
    await expect(claimHandle(OTHER_USER, newHandle())).rejects.toMatchObject({ code: '42501' });
    // Nor does it take away a follow of someone else's.
    await unfollowPlace(WASH, TEST_USER);
    const { data } = await serviceClient().from('journal_follows').select('follower_id').eq('node_id', WASH);
    expect(data).toEqual([{ follower_id: TEST_USER }]);
  });
});

// The rules of the portal's validateHandle (src/lib/listener.js), which has no tests of its own.
test('validateHandle rejects a reserved word and a bad format', () => {
  expect(validateHandle('')).toBe('Choose a handle for your field journal.');
  for (const bad of ['ab', 'a'.repeat(25), 'Wren', 'cactus wren', 'cactus-wren', 'wrén', ' wren', 'wren\n']) {
    expect(validateHandle(bad)).toBe('Use 3–24 lowercase letters, numbers, or underscores.');
  }
  const reserved = 'admin api journal me support help www mail node species dashboard register about donate listen';
  // Too short to get as far as the list.
  for (const word of reserved.split(' ').filter((one) => one !== 'me')) {
    expect(validateHandle(word)).toBe('That handle is reserved. Pick another one.');
  }
  for (const good of ['abc', 'cactus_wren', '123', 'a'.repeat(24)]) expect(validateHandle(good)).toBeNull();
});
