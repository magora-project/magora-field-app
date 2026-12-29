// How a recording leaves a phone. Expo's native `fetch` refuses React Native's
// `{ uri }` form part, so the module appends an expo-file-system `File`. The file
// and the network are stand-ins here; the form (React Native's, patched by Expo as
// on a phone) and the multipart encoder Expo's native `fetch` uses are real.
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';

import { sendListen, type Take } from '../../src/data/listen';

const mockGetSession = jest.fn();
const mockInsert = jest.fn();
jest.mock('../../src/lib/supabase', () => ({
  supabase: { auth: { getSession: () => mockGetSession() }, from: () => ({ insert: (row: object) => mockInsert(row) }) },
}));
jest.mock('../../src/lib/config', () => ({
  getConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'k', portalOrigin: 'http://127.0.0.1:8787' }),
}));

let mockBytes = new Uint8Array();
jest.mock('expo-file-system', () => ({
  File: class {
    type = 'audio/x-m4a';
    name: string | undefined;
    constructor(uri: string) {
      this.name = uri.split('/').pop();
    }
    get size() {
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
  mockInsert.mockResolvedValue({ error: null });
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

test('an empty file is refused before any request', async () => {
  mockBytes = new Uint8Array();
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
