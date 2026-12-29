/**
 * @jest-environment node
 */
// The local fake's `POST /api/insight` against contract entry 6: who needs to be
// signed in, and what each refusal says. It checks the fake, not the portal: the
// rules are copied from the portal source that entry names.
import { randomUUID } from 'crypto';
import type { Session } from '@supabase/supabase-js';

import { createCompleteDraft, portalOrigin, resetListens, serviceClient, signInTestUser, userClient } from './stack';

jest.setTimeout(60_000);

let session: Session;
let draft: string;

beforeAll(async () => {
  await resetListens();
  session = await signInTestUser();
  draft = await createCompleteDraft(session);
});

afterAll(async () => {
  await resetListens();
});

const fields = {
  species: [{ common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.82 }],
  lat: 29.251,
  lon: -103.25,
  detected_at: '2026-12-28T14:00:00Z',
};

async function insight(body: object, token?: string) {
  const res = await fetch(`${portalOrigin()}/api/insight`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const TEXT = { insight: 'The wash is busy this morning.' };

test('an unposted Listen needs a signed-in user', async () => {
  const body = { kind: 'mobile_detection', id: draft, ...fields };
  expect(await insight(body)).toEqual({
    status: 401,
    body: { error: 'Sign in to generate an insight for this Listen' },
  });
  expect(await insight(body, 'not-a-session')).toEqual({ status: 401, body: { error: 'Invalid or expired session' } });
  expect(await insight(body, session.access_token)).toEqual({ status: 200, body: TEXT });
});

test('an unposted Listen is described by the request, so its fields are checked', async () => {
  const base = { kind: 'mobile_detection', id: draft };
  // Missing, date only, no time zone, and a day that does not exist.
  for (const detected_at of [undefined, '2026-12-28', '2026-12-28T14:00:00', '2026-02-30T14:00:00Z']) {
    expect(await insight({ ...base, ...fields, detected_at }, session.access_token)).toEqual({
      status: 400,
      body: { error: 'detected_at is not an ISO-8601 timestamp' },
    });
  }
  // The session is checked before the fields.
  expect((await insight(base)).status).toBe(401);

  const { species, lat, lon, detected_at } = fields;
  for (const heard of [{}, { lat }]) {
    expect(await insight({ ...base, detected_at, ...heard }, session.access_token)).toEqual({
      status: 400,
      body: { error: 'species or nearby required' },
    });
  }
  for (const heard of [{ species }, { lat, lon }]) {
    expect((await insight({ ...base, detected_at, ...heard }, session.access_token)).status).toBe(200);
  }
});

test('a posted Listen needs no sign-in and only its id', async () => {
  const id = await createCompleteDraft(session);
  const { error } = await userClient(session).from('mobile_detections').update({ published: true }).eq('id', id);
  expect(error).toBeNull();
  expect(await insight({ kind: 'mobile_detection', id })).toEqual({ status: 200, body: TEXT });

  // A stored insight comes back as is.
  const stored = await serviceClient().rpc('set_detection_insight', { detection_id: id, insight_text: 'Stored text.' });
  expect(stored.error).toBeNull();
  expect(await insight({ kind: 'mobile_detection', id })).toEqual({ status: 200, body: { insight: 'Stored text.' } });
});

test('an id with no Listen is treated as unposted', async () => {
  const body = { kind: 'mobile_detection', id: randomUUID(), ...fields };
  expect((await insight(body)).status).toBe(401);
});
