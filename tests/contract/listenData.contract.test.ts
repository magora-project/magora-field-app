/**
 * @jest-environment node
 */
// The app's Listen data module (src/data/listen.ts), through the app's own
// client, against the local stack and the fake worker (contract entries 2 to 6).
//
// It runs as the web build does: the take's `uri` is a `blob:` URL. The native
// file upload is in tests/unit/listen.test.ts.
import { randomUUID } from 'crypto';
import type { Session } from '@supabase/supabase-js';

import {
  createListen,
  discardListen,
  fetchInsight,
  newListenId,
  pollListen,
  publishListen,
  sendListen,
  uploadAudio,
  type Take,
} from '../../src/data/listen';
import { supabase } from '../../src/lib/supabase';
import {
  AUDIO_BUCKET,
  listTestAudio,
  portalOrigin,
  resetListens,
  serviceClient,
  signInWithEmailOtp,
  supabaseUrl,
  TEST_AUDIO,
  TEST_EMAIL,
  TEST_LAT,
  TEST_LON,
} from './stack';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
// None of these load in plain Node. On web the app never touches expo-file-system.
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));
jest.mock('expo', () => ({ uuid: { v4: () => jest.requireActual<typeof import('crypto')>('crypto').randomUUID() } }));
jest.mock('expo-file-system', () => ({}));

jest.setTimeout(60_000);

// The seeded second user (supabase/seed.sql).
const OTHER_USER = '10000000-0000-4000-8000-000000000002';
const realFetch = globalThis.fetch;

let session: Session;
let uid: string;
let uri: string;

// supabaseUrl() and portalOrigin() stop the suite before any request unless
// both targets are this machine.
beforeAll(async () => {
  supabaseUrl();
  portalOrigin();
  await resetListens();
  session = await signInWithEmailOtp(TEST_EMAIL, supabase);
  uid = session.user.id;
  uri = URL.createObjectURL(new Blob([TEST_AUDIO as BlobPart], { type: 'audio/webm;codecs=opus' }));
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

afterAll(async () => {
  URL.revokeObjectURL(uri);
  await supabase.auth.signOut({ scope: 'local' });
  await supabase.auth.stopAutoRefresh();
  await resetListens();
});

function take(over: Partial<Take> = {}): Take {
  return {
    id: newListenId(),
    userId: uid,
    uri,
    ext: 'webm',
    lat: TEST_LAT,
    lon: TEST_LON,
    detectedAt: '2026-12-28T14:00:00.000Z',
    deviceInfo: { platform: 'contract-test', tz_offset: 360 },
    ...over,
  };
}

/** A row's fields for createListen, with audio the fake worker reads by name. */
function row(audioPath: string, over: Partial<Take> = {}) {
  const { uri: _uri, ext: _ext, ...rest } = take(over);
  return { ...rest, audioPath };
}

/** Rows as the database holds them, whoever owns them. */
async function rows(id: string) {
  const { data, error } = await serviceClient().from('mobile_detections').select('*').eq('id', id);
  if (error) throw error;
  return data ?? [];
}

async function sentAndComplete(over: Partial<Take> = {}): Promise<string> {
  const t = take(over);
  await sendListen(t);
  expect((await pollListen(t.id, { timeoutMs: 15_000, everyMs: 250 })).status).toBe('complete');
  return t.id;
}

/** Answers requests whose URL contains `part` with `answer`; the rest go through. */
function intercept(part: string, answer: (init: RequestInit | undefined, url: string) => Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes(part)) return realFetch(input, init);
    calls.push({ url, init });
    return answer(init, url);
  }) as typeof fetch;
  return calls;
}

test('newListenId gives a fresh v4 uuid', () => {
  const id = newListenId();
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(newListenId()).not.toBe(id);
});

describe('sending', () => {
  test('upload then create then poll completes', async () => {
    const t = take();
    const path = await uploadAudio(t.id, t.uri, t.ext);
    expect(path).toBe(`${uid}/${t.id}.webm`);
    const audio = await serviceClient().storage.from(AUDIO_BUCKET).download(path);
    expect(new Uint8Array(await audio.data!.arrayBuffer())).toEqual(TEST_AUDIO);

    await createListen({ ...t, audioPath: path });
    const result = await pollListen(t.id, { timeoutMs: 15_000, everyMs: 250 });
    expect(result.status).toBe('complete');
    expect(result.species?.[0].common_name).toBe('Cactus Wren');
  });

  test('the row has the portal queue shape', async () => {
    const before = Date.now();
    const input = row(`${uid}/hold-${randomUUID()}.webm`);
    const calls = intercept('/rest/v1/mobile_detections', (init, url) => realFetch(url, init));
    await createListen(input);

    // Not sent at all, rather than sent and dropped by the guard trigger.
    const sent = JSON.parse(String(calls[0].init?.body));
    expect(sent).not.toHaveProperty('species');
    expect(sent).not.toHaveProperty('insight');

    const [saved] = await rows(input.id);
    expect(saved).toMatchObject({
      user_id: uid,
      lat: TEST_LAT,
      lon: TEST_LON,
      status: 'pending',
      published: false,
      audio_path: input.audioPath,
      device_info: input.deviceInfo,
    });
    expect(new Date(saved.detected_at).toISOString()).toBe(input.detectedAt);
    expect(Math.abs(new Date(saved.synced_at).getTime() - before)).toBeLessThan(10_000);
  });

  test('createListen twice with one id makes one row', async () => {
    const input = row(`${uid}/hold-${randomUUID()}.webm`);
    await createListen(input);
    await createListen(input);
    expect(await rows(input.id)).toHaveLength(1);
  });

  test("createListen fails when the id is another person's Listen", async () => {
    const input = row(`${uid}/hold-${randomUUID()}.webm`);
    const { error } = await serviceClient()
      .from('mobile_detections')
      .insert({ id: input.id, user_id: OTHER_USER, lat: 1, lon: 2, status: 'complete' });
    expect(error).toBeNull();

    await expect(createListen(input)).rejects.toMatchObject({ code: '23505' });
    expect(await rows(input.id)).toEqual([expect.objectContaining({ user_id: OTHER_USER, status: 'complete', lat: 1 })]);
  });

  test('sendListen inserts nothing when upload throws', async () => {
    const t = take();
    const create = jest.fn(createListen);
    const upload = jest.fn(async () => {
      throw new Error('network down');
    });
    await expect(sendListen(t, { uploadAudio: upload, createListen: create })).rejects.toThrow('network down');
    expect(create).not.toHaveBeenCalled();
    expect(await rows(t.id)).toEqual([]);
  });

  test('a refused upload throws, and makes no row', async () => {
    const t = take();
    intercept('/functions/v1/storage-upload', async () => Response.json({ error: 'File too large' }, { status: 400 }));
    await expect(sendListen(t)).rejects.toThrow('File too large');
    expect(await rows(t.id)).toEqual([]);
  });

  test('an empty recording is not uploaded', async () => {
    const empty = URL.createObjectURL(new Blob([]));
    const t = take({ uri: empty });
    await expect(sendListen(t)).rejects.toMatchObject({ code: 'no-audio' });
    expect(await rows(t.id)).toEqual([]);
    URL.revokeObjectURL(empty);
  });

  test('a recording that is gone is not uploaded', async () => {
    const gone = URL.createObjectURL(new Blob([TEST_AUDIO as BlobPart]));
    URL.revokeObjectURL(gone);
    const t = take({ uri: gone });
    await expect(sendListen(t)).rejects.toMatchObject({ code: 'no-audio' });
    expect(await rows(t.id)).toEqual([]);
  });

  test('sendListen retried after success makes one row', async () => {
    const t = take();
    await sendListen(t);
    expect((await pollListen(t.id, { timeoutMs: 15_000, everyMs: 250 })).status).toBe('complete');
    await publishListen(t.id);
    const before = await rows(t.id);

    await sendListen(t);
    // The same row, untouched: still complete, posted, with its species.
    expect(await rows(t.id)).toEqual(before);
    expect(before).toHaveLength(1);
  });

  test('sendListen after a lost insert reply makes one row', async () => {
    const t = take();
    intercept('/rest/v1/mobile_detections', async (init, url) => {
      await realFetch(url, init);
      throw new TypeError('network dropped');
    });
    await expect(sendListen(t)).rejects.toBeTruthy();
    globalThis.fetch = realFetch;
    expect(await rows(t.id)).toHaveLength(1);

    await sendListen(t);
    expect(await rows(t.id)).toHaveLength(1);
  });

  test("a take recorded by another account is not sent as this one's", async () => {
    const t = take({ userId: OTHER_USER });
    await expect(sendListen(t)).rejects.toMatchObject({ code: 'wrong-account' });
    expect((await listTestAudio()).filter((path) => path.includes(t.id))).toEqual([]);
    expect(await rows(t.id)).toEqual([]);
  });
});

describe('polling', () => {
  test('poll times out', async () => {
    const input = row(`${uid}/hold-${randomUUID()}.webm`);
    await createListen(input);
    expect(await pollListen(input.id, { timeoutMs: 1_000, everyMs: 200 })).toEqual({ status: 'timeout' });
  });

  test('a failed Listen gives failed', async () => {
    const input = row(`${uid}/fail-${randomUUID()}.webm`);
    await createListen(input);
    expect(await pollListen(input.id, { timeoutMs: 15_000, everyMs: 250 })).toEqual({ status: 'failed' });
  });

  test('failed reads do not end the poll', async () => {
    const id = await sentAndComplete();
    let reads = 0;
    intercept('/rest/v1/mobile_detections', async (init, url) => {
      reads++;
      if (reads === 1) throw new TypeError('network down');
      if (reads === 2) return Response.json({ message: 'bad gateway' }, { status: 502 });
      return realFetch(url, init);
    });
    expect((await pollListen(id, { timeoutMs: 10_000, everyMs: 50 })).status).toBe('complete');
    expect(reads).toBe(3);
  });

  test('a read that never answers does not hold the poll past its timeout', async () => {
    intercept('/rest/v1/mobile_detections', () => new Promise(() => {}));
    const started = Date.now();
    expect(await pollListen(randomUUID(), { timeoutMs: 500, everyMs: 50 })).toEqual({ status: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('posting and discarding', () => {
  async function isPublic(id: string) {
    const { data, error } = await supabase.from('public_mobile_detections').select('id').eq('id', id);
    if (error) throw error;
    return data.length === 1;
  }

  test('publish then discard', async () => {
    const id = await sentAndComplete();
    expect(await isPublic(id)).toBe(false);
    await publishListen(id);
    expect(await isPublic(id)).toBe(true);
    await discardListen(id);
    expect(await isPublic(id)).toBe(false);
    expect(await rows(id)).toEqual([]);
  });

  test("another person's Listen is neither posted nor deleted, and the caller is told", async () => {
    const id = randomUUID();
    const { error } = await serviceClient()
      .from('mobile_detections')
      .insert({ id, user_id: OTHER_USER, lat: 1, lon: 2, status: 'complete' });
    expect(error).toBeNull();

    // Row level security filters these: the server reports no error.
    await expect(publishListen(id)).rejects.toMatchObject({ code: 'not-found' });
    await expect(discardListen(id)).rejects.toMatchObject({ code: 'not-found' });
    expect(await rows(id)).toEqual([expect.objectContaining({ user_id: OTHER_USER, published: false })]);
  });
});

describe('insight', () => {
  test("fetchInsight returns the fake's text for an unposted Listen, and stores nothing", async () => {
    const id = await sentAndComplete();
    const calls = intercept('/api/insight', (init, url) => realFetch(url, init));
    expect(await fetchInsight(id)).toBe('The wash is busy this morning.');
    expect((await rows(id))[0].insight).toBeNull();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${portalOrigin()}/api/insight`);
    // The token must not follow a redirect off the portal.
    expect(calls[0].init?.redirect).toBe('error');
    const body = JSON.parse(String(calls[0].init?.body));
    expect({ ...body, detected_at: new Date(body.detected_at).toISOString() }).toEqual({
      kind: 'mobile_detection',
      id,
      species: [{ common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.82 }],
      lat: TEST_LAT,
      lon: TEST_LON,
      detected_at: '2026-12-28T14:00:00.000Z',
      tz_offset: 360,
      habitat_type: null,
      canopy_cover: null,
      water_present: null,
      disturbance_level: null,
    });
  });

  test('species that are hidden or below the confidence floor are not sent', async () => {
    const id = await sentAndComplete();
    const heard = [
      { common_name: 'Verdin', scientific_name: 'Auriparus flaviceps', confidence: 0.3 },
      { common_name: 'Canyon Towhee', scientific_name: 'Melozone fusca', confidence: 0.29 },
      { common_name: 'Human vocal', scientific_name: 'Human vocal', confidence: 0.9 },
    ];
    const { error } = await serviceClient().from('mobile_detections').update({ species: heard }).eq('id', id);
    expect(error).toBeNull();
    const calls = intercept('/api/insight', async () => Response.json({ insight: 'x' }));
    expect(await fetchInsight(id)).toBe('x');
    expect(JSON.parse(String(calls[0].init?.body)).species).toEqual([heard[0]]);
  });

  test('a refusal, a dropped request, an unreadable answer and an unknown id give null', async () => {
    const id = await sentAndComplete();
    const answers: (() => Promise<Response>)[] = [
      async () => Response.json({ error: 'Invalid or expired session' }, { status: 401 }),
      async () => Response.json({ insight: 'not a 200' }, { status: 202 }),
      async () => new Response('<html>', { status: 200 }),
      async () => Response.json({}, { status: 200 }),
      async () => {
        throw new TypeError('network down');
      },
    ];
    for (const answer of answers) {
      intercept('/api/insight', answer);
      expect(await fetchInsight(id)).toBeNull();
    }
    // A 401 can be an Auth outage: it must not sign the user out.
    expect((await supabase.auth.getSession()).data.session?.user.id).toBe(uid);

    const calls = intercept('/api/insight', async () => Response.json({ insight: 'x' }));
    expect(await fetchInsight(randomUUID())).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

// Last: it signs the app's client out.
describe('signed out', () => {
  let id: string;
  beforeAll(async () => {
    id = await sentAndComplete();
    await supabase.auth.signOut({ scope: 'local' });
  });

  test('fetchInsight signed out gives null', async () => {
    expect(await fetchInsight(id)).toBeNull();
  });

  test('sending, posting and discarding say so and change nothing', async () => {
    const t = take();
    await expect(sendListen(t)).rejects.toMatchObject({ code: 'signed-out' });
    await expect(publishListen(id)).rejects.toMatchObject({ code: 'signed-out' });
    await expect(discardListen(id)).rejects.toMatchObject({ code: 'signed-out' });
    expect(await rows(t.id)).toEqual([]);
    expect(await rows(id)).toEqual([expect.objectContaining({ published: false })]);
  });
});
