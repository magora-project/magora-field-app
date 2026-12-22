/**
 * @jest-environment node
 */
// Contract tests for the Listen loop (spec §3) against the local stack and the
// fake worker. Start the stack first: `bash scripts/cloud-session-start.sh`
// (locally, with FIELD_STACK=1).
//
// Each test makes its own Listen, so any one of them passes alone
// (`npm run test:contract -- -t '<name>'`).
import { randomUUID } from 'crypto';
import type { Session, SupabaseClient } from '@supabase/supabase-js';

import {
  AUDIO_BUCKET,
  TEST_AUDIO,
  createCompleteDraft,
  insertPendingListen,
  listTestAudio,
  localClient,
  readOwnListen,
  resetListens,
  serviceClient,
  signInTestUser,
  uploadViaFunction,
  userClient,
  waitForListenStatus,
} from './stack';

jest.setTimeout(60_000);

let session: Session;
let uid: string;
let db: SupabaseClient;

beforeAll(async () => {
  await resetListens();
  session = await signInTestUser();
  uid = session.user.id;
  db = userClient(session);
});

afterAll(async () => {
  await resetListens();
});

async function publicRows(id: string) {
  const { data, error } = await localClient()
    .from('public_mobile_detections')
    .select('id, lat, lon, species')
    .eq('id', id);
  expect(error).toBeNull();
  return data ?? [];
}

describe('Listen contract', () => {
  test('upload lands at {uid}/{filename} in temp-audio', async () => {
    const res = await uploadViaFunction(session, AUDIO_BUCKET, 't1.m4a', TEST_AUDIO);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ path: `${uid}/t1.m4a` });

    const { data, error } = await serviceClient().storage.from(AUDIO_BUCKET).list(uid, { search: 't1.m4a' });
    expect(error).toBeNull();
    expect((data ?? []).map((o) => o.name)).toContain('t1.m4a');
  });

  test('pending insert is enqueued and completed by the worker', async () => {
    const id = randomUUID();
    const upload = await uploadViaFunction(session, AUDIO_BUCKET, `${id}.m4a`, TEST_AUDIO);
    expect(upload.status).toBe(200);
    expect(upload.body.path).toBe(`${uid}/${id}.m4a`);

    await insertPendingListen(db, uid, id, upload.body.path as string);
    expect((await readOwnListen(db, id))?.status).toMatch(/^(pending|complete)$/);

    const row = await waitForListenStatus(db, id, 'complete');
    expect(row?.status).toBe('complete');
    expect(row?.species?.[0]?.common_name).toBe('Cactus Wren');
  });

  test('unpublished complete row is not public', async () => {
    const id = await createCompleteDraft(session);
    expect(await publicRows(id)).toEqual([]);
  });

  test('publishing makes it public', async () => {
    const id = await createCompleteDraft(session);
    expect(await publicRows(id)).toEqual([]);

    const { error } = await db.from('mobile_detections').update({ published: true }).eq('id', id);
    expect(error).toBeNull();

    const rows = await publicRows(id);
    expect(rows).toHaveLength(1);
    expect(rows[0].lat).toBe(29.251);
    expect(rows[0].lon).toBe(-103.25);
    expect(rows[0].species[0].common_name).toBe('Cactus Wren');
  });

  test('an owner insert that is not a fresh pending draft is refused', async () => {
    // RLS `insert own detections` (portal 20261206): no species, insight or post on insert.
    const id = randomUUID();
    const { error } = await db.from('mobile_detections').insert({
      id,
      user_id: uid,
      lat: 29.25,
      lon: -103.25,
      status: 'pending',
      species: [{ common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.9 }],
      published: false,
    });
    expect(error?.code).toBe('42501');
    const { data } = await serviceClient().from('mobile_detections').select('id').eq('id', id);
    expect(data).toEqual([]);
  });

  test('an owner update of any column but published is refused', async () => {
    // `authenticated` holds UPDATE on `published` only (portal 20261206).
    const id = await createCompleteDraft(session);
    const before = await serviceClient().from('mobile_detections').select('range_status').eq('id', id).single();
    expect(before.error).toBeNull();

    const { error } = await db.from('mobile_detections').update({ range_status: 'plausible', published: true }).eq('id', id);
    expect(error?.code).toBe('42501');

    const after = await serviceClient().from('mobile_detections').select('range_status, published').eq('id', id).single();
    expect(after.data).toEqual({ range_status: before.data?.range_status, published: false });
  });

  test('the insight write-back RPC is refused to the owner and to anon', async () => {
    // Portal 20261221: only the server's /api/insight stores an insight (contract entry 6).
    const id = await createCompleteDraft(session);
    const { error: postError } = await db.from('mobile_detections').update({ published: true }).eq('id', id);
    expect(postError).toBeNull();

    for (const client of [db, localClient()]) {
      const { error } = await client.rpc('set_detection_insight', { detection_id: id, insight_text: 'x' });
      expect(error?.code).toBe('42501');
    }

    const after = await serviceClient().from('mobile_detections').select('insight').eq('id', id).single();
    expect(after.error).toBeNull();
    expect(after.data?.insight).toBeNull();
  });

  test('discard deletes own draft', async () => {
    // The app's discard: a complete Listen the user chose not to post.
    const id = await createCompleteDraft(session);

    const { error } = await db.from('mobile_detections').delete().eq('id', id);
    expect(error).toBeNull();

    expect(await readOwnListen(db, id)).toBeNull();
    // Gone from the table, not only hidden from the user.
    const { data } = await serviceClient().from('mobile_detections').select('id').eq('id', id);
    expect(data).toEqual([]);
  });

  test('fail- audio ends failed', async () => {
    const id = randomUUID();
    await insertPendingListen(db, uid, id, `${uid}/fail-${id}.m4a`);

    const row = await waitForListenStatus(db, id, 'failed');
    expect(row?.status).toBe('failed');
    expect(row?.species).toBeNull();
  });
});

describe('test helpers', () => {
  test('resetListens removes audio with no row and audio of deleted rows', async () => {
    // An upload that never got a row (as in the upload test).
    const orphanName = `orphan-${randomUUID()}.m4a`;
    const orphan = await uploadViaFunction(session, AUDIO_BUCKET, orphanName, TEST_AUDIO);
    expect(orphan.body.path).toBe(`${uid}/${orphanName}`);
    // A discarded draft: its row is gone, its audio is not.
    const draft = await createCompleteDraft(session);
    expect((await db.from('mobile_detections').delete().eq('id', draft)).error).toBeNull();
    const before = await listTestAudio();
    expect(before).toContain(`${uid}/${orphanName}`);
    expect(before).toContain(`${uid}/${draft}.m4a`);

    await resetListens();

    expect(await listTestAudio()).toEqual([]);
  });
});
