// The Listen data module where the contract tests cannot reach: the native upload
// and requests that never answer.
//
// How a recording leaves a phone. Expo's native `fetch` refuses React Native's
// `{ uri }` form part, so the module appends an expo-file-system `File`. The file
// and the network are stand-ins here; the form (React Native's, patched by Expo as
// on a phone) and the multipart encoder Expo's native `fetch` uses are real.
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';

import { discardPrivate } from '../../src/data/journal';
import {
  createListen,
  discardListen,
  fetchInsight,
  pollListen,
  publishListen,
  sendListen,
  type Take,
} from '../../src/data/listen';

const mockGetSession = jest.fn();
const mockInsert = jest.fn();
const mockAnswer = jest.fn();
const mockSignal = jest.fn();
// A query: every step returns itself, and awaiting it gives mockAnswer's result.
const mockQuery = () => {
  const query: Record<string, unknown> = {
    insert: (row: object) => {
      mockInsert(row);
      return query;
    },
    abortSignal: (signal: AbortSignal) => {
      mockSignal(signal);
      return query;
    },
    then: (ok: (v: unknown) => void, fail: (e: unknown) => void) => mockAnswer().then(ok, fail),
  };
  for (const step of ['select', 'update', 'delete', 'eq', 'is', 'retry', 'maybeSingle']) query[step] = () => query;
  return query;
};
jest.mock('../../src/lib/supabase', () => ({
  supabase: { auth: { getSession: () => mockGetSession() }, from: () => mockQuery() },
}));
jest.mock('../../src/lib/config', () => ({
  getConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'k', portalOrigin: 'http://127.0.0.1:8787' }),
}));

let mockBytes = new Uint8Array();
let mockExists = true;
jest.mock('expo-file-system', () => ({
  File: class {
    type = 'audio/x-m4a';
    name: string | undefined;
    constructor(uri: string) {
      this.name = uri.split('/').pop();
    }
    get exists() {
      return mockExists;
    }
    get size() {
      // As on iOS, where reading a missing file's size throws.
      if (!mockExists) throw new Error('no such file');
      return mockBytes.length;
    }
    async bytes() {
      return mockBytes;
    }
  },
}));

const take: Take = {
  id: '7d9f6c1e-52a4-4c0e-9a51-0f7f7a3f5b11',
  userId: 'user-1',
  uri: 'file:///data/recording-9.m4a',
  ext: 'm4a',
  lat: 29.25,
  lon: -103.25,
  detectedAt: '2026-12-28T14:00:00.000Z',
  deviceInfo: { tz_offset: 360 },
};

const realFetch = globalThis.fetch;
const realFormData = globalThis.FormData;
const fetchMock = jest.fn();
beforeAll(() => {
  const native = jest.requireActual<{ default: typeof FormData }>('react-native/Libraries/Network/FormData').default;
  // jest-expo replaces this module with a stub.
  jest
    .requireActual<typeof import('expo/src/winter/FormData')>('expo/src/winter/FormData')
    .installFormDataPatch(native);
  globalThis.FormData = native;
});
beforeEach(() => {
  jest.clearAllMocks();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  mockBytes = new TextEncoder().encode('AUDIO');
  mockGetSession.mockResolvedValue({ data: { session: { access_token: 't', user: { id: 'user-1' } } }, error: null });
  mockExists = true;
  mockAnswer.mockResolvedValue({ data: null, error: null, status: 201 });
});
afterAll(() => {
  globalThis.fetch = realFetch;
  globalThis.FormData = realFormData;
});

test('a file on the phone uploads as multipart, then the row is made', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ path: `user-1/${take.id}.m4a` }) });
  await sendListen(take);

  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('http://127.0.0.1:54321/functions/v1/storage-upload');
  expect(init.headers).toEqual({ Authorization: 'Bearer t' });
  const { body } = await convertFormDataAsync(init.body, 'B');
  const text = new TextDecoder().decode(body);
  expect(text).toMatch(/name="file"; filename="recording-9\.m4a"\r\n[^]*\r\n\r\nAUDIO\r\n/);
  expect(text).toContain('name="bucket"\r\n\r\ntemp-audio\r\n');
  expect(text).toContain(`name="filename"\r\n\r\n${take.id}.m4a\r\n`);

  // Why not `{ uri }`: if Expo ever accepts it, this fails and `File` can go.
  const uriForm = new FormData();
  uriForm.append('file', { uri: take.uri, name: 'a.m4a', type: 'audio/mp4' } as unknown as Blob);
  await expect(convertFormDataAsync(uriForm, 'B')).rejects.toThrow('Unsupported FormDataPart');

  expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ audio_path: `user-1/${take.id}.m4a` }));
});

test.each([
  ['empty', () => (mockBytes = new Uint8Array())],
  ['missing', () => (mockExists = false)],
])('an %s file is refused before any request', async (_name, arrange) => {
  arrange();
  await expect(sendListen(take)).rejects.toMatchObject({ code: 'no-audio' });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(mockInsert).not.toHaveBeenCalled();
});

test('a session that could not be read is not reported as signed out', async () => {
  const offline = new Error('Failed to fetch');
  mockGetSession.mockResolvedValue({ data: { session: null }, error: offline });
  await expect(sendListen(take)).rejects.toBe(offline);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('an insert answered without a created row is a failure', async () => {
  // How supabase-js reports a 404 with an empty body.
  mockAnswer.mockResolvedValue({ data: null, error: null, status: 204 });
  await expect(createListen({ ...take, audioPath: 'p' })).rejects.toThrow('not saved');
});

describe('a request that never answers', () => {
  const never = () => new Promise(() => {});
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('does not use up the poll', async () => {
    mockAnswer.mockImplementationOnce(never).mockResolvedValue({ data: { status: 'complete', species: [] }, error: null });
    const result = pollListen(take.id);
    await jest.advanceTimersByTimeAsync(15_000);
    await expect(Promise.race([result, 'still waiting'])).resolves.toEqual({ status: 'complete', species: [] });
  });

  test('fails the upload, and makes no row', async () => {
    fetchMock.mockImplementation(never);
    const sent = expect(sendListen(take)).rejects.toMatchObject({ code: 'no-answer' });
    await jest.advanceTimersByTimeAsync(300_000);
    await sent;
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  test.each([
    ['insert', () => createListen({ ...take, audioPath: 'p' })],
    ['post', () => publishListen(take.id)],
    ['discard', () => discardListen(take.id)],
    ['discard from the Journal', () => discardPrivate(take.userId, take.id)],
  ])('fails the %s', async (_name, call) => {
    mockAnswer.mockImplementation(never);
    const done = expect(call()).rejects.toMatchObject({ code: 'no-answer' });
    await jest.advanceTimersByTimeAsync(30_000);
    await done;
    // So that a write still waiting to go out cannot land after the failure.
    expect(mockSignal.mock.calls[0][0].aborted).toBe(true);
  });

  test('gives no insight', async () => {
    mockAnswer.mockResolvedValue({ data: { species: [], device_info: null }, error: null });
    fetchMock.mockImplementation(never);
    const insight = fetchInsight(take.id);
    await jest.advanceTimersByTimeAsync(30_000);
    await expect(insight).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
