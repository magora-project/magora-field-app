/**
 * @jest-environment node
 */
// A person's own Listens (src/data/journal.ts), through the app's own client, against the
// seeded local stack (contract entry 7, "Journal: my Listens").
import { randomUUID } from 'crypto';

import { JOURNAL_LIMIT, myListens } from '../../src/data/journal';
import { publishListen } from '../../src/data/listen';
import { supabase } from '../../src/lib/supabase';
import { localClient, resetListens, SEEDED_LISTEN_IDS, serviceClient, signInWithEmailOtp, supabaseUrl, TEST_EMAIL } from './stack';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));
jest.mock('expo', () => ({ uuid: {} }));
jest.mock('expo-file-system', () => ({}));

jest.setTimeout(30_000);

const TEST_USER = '10000000-0000-4000-8000-000000000001';
const OTHER_USER = '10000000-0000-4000-8000-000000000002';
/** The test user's own, newest first. The seventh is the other user's. */
const seeded = SEEDED_LISTEN_IDS.slice(0, 6);
const WREN = { common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.8 };

/** What a test added, to remove after it. */
const sessions: string[] = [];
const newUsers: string[] = [];

const signInTestUser = async () => (await signInWithEmailOtp(TEST_EMAIL, supabase)).user.id;
const ids = async (userId: string) => (await myListens(userId)).map(({ id }) => id);

/** A complete draft of the test user, made now, unless `over` says otherwise. Returns its id. */
async function addListen(over: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const row = { id, user_id: TEST_USER, detected_at: new Date().toISOString(), lat: 29.25, lon: -103.25 };
  const { error } = await serviceClient()
    .from('mobile_detections')
    .insert({ ...row, status: 'complete', published: false, species: [WREN], observer_notes: 'by the gate', ...over });
  if (error) throw error;
  return id;
}

/** An outing of the test user, posted from the portal, with one recording. */
async function addOuting() {
  const id = randomUUID();
  const { error } = await serviceClient().from('listen_sessions').insert({ id, user_id: TEST_USER, lat: 29.25, lon: -103.25, published: true });
  if (error) throw error;
  sessions.push(id);
  return { id, recording: await addListen({ session_id: id }) };
}

beforeAll(async () => {
  supabaseUrl();
  await resetListens();
});
afterEach(async () => {
  await supabase.auth.signOut({ scope: 'local' });
  const admin = serviceClient();
  const errors: ({ message: string } | null)[] = [];
  // Each step runs even if an earlier one failed.
  await resetListens().catch((error) => errors.push(error));
  errors.push((await admin.from('listen_sessions').delete().in('id', sessions.splice(0))).error);
  for (const id of newUsers.splice(0)) errors.push((await admin.auth.admin.deleteUser(id)).error);
  expect(errors.filter(Boolean)).toEqual([]);
});
afterAll(() => supabase.auth.stopAutoRefresh());

test('own drafts and posts, newest first', async () => {
  const uid = await signInTestUser();
  const draft = await addListen();
  const old = await addListen({ detected_at: new Date(Date.now() - 400 * 86_400_000).toISOString(), status: 'failed', species: null });
  const listens = await myListens(uid);
  expect(listens.map(({ id }) => id)).toEqual([draft, ...seeded, old]);
  // The whole row: not where it was, nor its notes.
  expect(listens[0]).toEqual({
    id: draft,
    detected_at: expect.any(String),
    status: 'complete',
    species: [WREN],
    published: false,
    range_status: expect.stringMatching(/^(plausible|unchecked)$/),
    session_id: null,
  });
  expect(listens[1]).toMatchObject({ status: 'complete', published: true });
  expect(listens[7]).toMatchObject({ status: 'failed', species: null, published: false });
});

test("another user's rows are not visible", async () => {
  // The other user has a draft, and the test user has posts, which anyone may see elsewhere.
  await signInTestUser();
  expect(await ids(OTHER_USER)).toEqual([]);
  await supabase.auth.signOut({ scope: 'local' });
  const { user } = await signInWithEmailOtp(`new-${Date.now()}@example.invalid`, supabase);
  newUsers.push(user.id);
  expect(await ids(TEST_USER)).toEqual([]);
  expect(await ids(user.id)).toEqual([]);
});

test('signed out, nothing is returned', async () => {
  expect(await ids(TEST_USER)).toEqual([]);
});

test('a recording from a posted portal outing says which outing, and stays unpublished', async () => {
  const uid = await signInTestUser();
  const { id, recording } = await addOuting();
  expect((await myListens(uid))[0]).toMatchObject({ id: recording, session_id: id, published: false });
  const { data } = await localClient().from('public_listen_sessions').select('capture_count').eq('id', id);
  expect(data).toEqual([{ capture_count: 1 }]);
});

test('a draft that is posted is posted in the next read, and public', async () => {
  const uid = await signInTestUser();
  const draft = await addListen();
  await publishListen(draft);
  // Again, as after an answer that was lost.
  await publishListen(draft);
  const mine = (await myListens(uid)).filter(({ id }) => id === draft);
  expect(mine).toEqual([expect.objectContaining({ published: true })]);
  const { data } = await localClient().from('public_mobile_detections').select('id').eq('id', draft);
  expect(data).toEqual([{ id: draft }]);
});

test("another account's draft cannot be posted", async () => {
  const draft = await addListen();
  const { user } = await signInWithEmailOtp(`new-${Date.now()}@example.invalid`, supabase);
  newUsers.push(user.id);
  await expect(publishListen(draft)).rejects.toMatchObject({ code: 'not-found' });
  const { data } = await serviceClient().from('mobile_detections').select('published').eq('id', draft).single();
  expect(data).toEqual({ published: false });
});

test('no more than the newest 100', async () => {
  const uid = await signInTestUser();
  const at = Date.now();
  const made = Array.from({ length: JOURNAL_LIMIT }, (_, i) => ({
    id: randomUUID(),
    user_id: TEST_USER,
    detected_at: new Date(at - i * 1_000).toISOString(),
    lat: 29.25,
    lon: -103.25,
    status: 'complete',
    published: false,
    species: [WREN],
  }));
  const { error } = await serviceClient().from('mobile_detections').insert(made);
  expect(error).toBeNull();
  expect(JOURNAL_LIMIT).toBe(100);
  expect(await ids(uid)).toEqual(made.map(({ id }) => id));
});
