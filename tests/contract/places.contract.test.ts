/**
 * @jest-environment node
 */
// The places a person follows (src/data/places.ts), through the app's own client, against the
// seeded local stack (contract entry 7, "Places: follows").
import { randomUUID } from 'crypto';

import { followPlace, unfollowPlace } from '../../src/data/place';
import { followedPlaces } from '../../src/data/places';
import { supabase } from '../../src/lib/supabase';
import { serviceClient, signInWithEmailOtp, supabaseUrl, TEST_EMAIL } from './stack';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

jest.setTimeout(30_000);

const MESA = '20000000-0000-4000-8000-000000000002';
const TEST_USER = '10000000-0000-4000-8000-000000000001';
const COTTONWOOD = {
  id: '20000000-0000-4000-8000-000000000001',
  name: 'Cottonwood Wash',
  habitat_type: 'Riparian',
  elevation_m: 2200,
  elevation_unit: 'ft',
  is_active: true,
};

/** What a test added, to remove after it. */
const addedNodes: string[] = [];
const newUsers: string[] = [];

const signInTestUser = async () => (await signInWithEmailOtp(TEST_EMAIL, supabase)).user.id;
const names = async (userId: string) => (await followedPlaces(userId)).map(({ name }) => name);

beforeAll(() => {
  supabaseUrl();
});
afterEach(async () => {
  await supabase.auth.signOut({ scope: 'local' });
  const admin = serviceClient();
  // Each step runs even if an earlier one failed.
  const errors: ({ message: string } | null)[] = [
    (await admin.from('journal_follows').delete().eq('node_id', MESA)).error,
    // Its follows go with it.
    (await admin.from('nodes').delete().in('id', addedNodes.splice(0))).error,
  ];
  for (const id of newUsers.splice(0)) errors.push((await admin.auth.admin.deleteUser(id)).error);
  expect(errors.filter(Boolean)).toEqual([]);
});
afterAll(() => supabase.auth.stopAutoRefresh());

test('followed places only', async () => {
  // The whole row: not its owner, its position or who follows it.
  expect(await followedPlaces(await signInTestUser())).toEqual([COTTONWOOD]);
});

test('a new follow is in the list, by name, and gone after unfollowing', async () => {
  const uid = await signInTestUser();
  await followPlace(MESA, uid);
  expect(await names(uid)).toEqual(['Cottonwood Wash', 'Mesa Trail post']);
  await unfollowPlace(MESA, uid);
  expect(await names(uid)).toEqual(['Cottonwood Wash']);
});

test("another account's follows are not returned", async () => {
  const { user } = await signInWithEmailOtp(`new-${Date.now()}@example.invalid`, supabase);
  newUsers.push(user.id);
  expect(await followedPlaces(TEST_USER)).toEqual([]);
  expect(await followedPlaces(user.id)).toEqual([]);
});

test('signed out, nothing is returned', async () => {
  expect(await followedPlaces(TEST_USER)).toEqual([]);
});

test('a followed place with no plausible detection is listed, also when it is offline', async () => {
  const uid = await signInTestUser();
  const id = randomUUID();
  addedNodes.push(id);
  // First by name, though it was followed last.
  const { error } = await serviceClient().from('nodes').insert({ id, name: 'Agave Bench', hardware_type: 'pi', is_active: false });
  expect(error).toBeNull();
  await followPlace(id, uid);
  const places = await followedPlaces(uid);
  expect(places.map(({ name }) => name)).toEqual(['Agave Bench', 'Cottonwood Wash']);
  expect(places[0]).toMatchObject({ id, is_active: false });
});
