/**
 * @jest-environment node
 */
// Discard in the Listen tab (src/listen/useListenFlow.ts): the tab's own hook and data modules,
// against the local stack and its fake worker. Only the phone is replaced: the recorder, the
// location and the router.
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { supabase } from '../../src/lib/supabase';
import { onPostNews } from '../../src/listen/postNews';
import { useListenFlow } from '../../src/listen/useListenFlow';
import type { Recorder } from '../../src/listen/useRecorder';
import {
  localClient,
  pollUntil,
  resetListens,
  serviceClient,
  signInWithEmailOtp,
  sleep,
  supabaseUrl,
  TEST_AUDIO,
  TEST_EMAIL,
  TEST_LAT,
  TEST_LON,
} from './stack';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, AppState: { currentState: 'active' } }));
jest.mock('expo', () => ({ uuid: { v4: () => jest.requireActual<typeof import('crypto')>('crypto').randomUUID() } }));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-router', () => ({ router: {} }));
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: async () => ({ status: 'granted', granted: true, canAskAgain: true }),
  getCurrentPositionAsync: async () => ({
    coords: { latitude: mockSpot.lat, longitude: mockSpot.lon, accuracy: 20 },
    timestamp: Date.now(),
  }),
}));
const mockSpot = { lat: TEST_LAT, lon: TEST_LON };

type View = Pick<Recorder, 'machine' | 'level' | 'uri' | 'problem'>;
const READY: View = { machine: { state: 'ready', elapsedMs: 0 }, level: 0, uri: null, problem: null };
let mockSetView: (view: View) => void;
const mockReady = READY;
jest.mock('../../src/listen/useRecorder', () => ({
  useRecorder: () => {
    const [view, setView] = jest.requireActual<typeof import('react')>('react').useState(mockReady);
    mockSetView = setView;
    return { ...view, start: async () => {}, stop: async () => {} };
  },
}));

jest.setTimeout(60_000);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let flow: ReturnType<typeof useListenFlow>;
let app: ReactTestRenderer;
let heard: unknown[];
let stop: () => void;

function Tab() {
  const now = useListenFlow();
  // eslint-disable-next-line react-hooks/globals -- how the test reads the hook
  flow = now;
  return null;
}

const show = (change: Partial<View>) => act(async () => mockSetView({ ...READY, ...change }));
/** Waits for a step. `act` shows what changed only when it ends, so one for each look. */
const until = (at: string) =>
  pollUntil(
    async () => {
      await act(async () => {
        await sleep(50);
      });
      return flow.step.at;
    },
    (now) => now === at,
    20_000,
  );

/** The one row that the tab made, as the server has it, whoever may see it. */
async function stored() {
  const { data, error } = await serviceClient()
    .from('mobile_detections')
    .select('id, published')
    .gte('synced_at', new Date(Date.now() - 60_000).toISOString());
  if (error) throw error;
  return data;
}
async function isPublic(id: string) {
  const { data, error } = await localClient().from('public_mobile_detections').select('id').eq('id', id);
  if (error) throw error;
  return data.length === 1;
}
/** Behind the tab's back, as from the portal or another device. */
async function postElsewhere(id: string) {
  const { error } = await serviceClient().from('mobile_detections').update({ published: true }).eq('id', id);
  if (error) throw error;
}

/** A take is recorded, sent and heard, and the tab offers it as private. Returns its id. */
async function resultOfATake(): Promise<string> {
  const uri = URL.createObjectURL(new Blob([TEST_AUDIO as BlobPart], { type: 'audio/webm;codecs=opus' }));
  await show({ machine: { state: 'recording', elapsedMs: 20_000 } });
  await show({ machine: { state: 'stopped', elapsedMs: 20_000 }, uri });
  await until('result');
  expect(flow.maybePublic).toBe(false);
  const [row, ...others] = await stored();
  expect(others).toEqual([]);
  expect(row.published).toBe(false);
  return row.id;
}

beforeEach(async () => {
  supabaseUrl();
  await resetListens();
  await signInWithEmailOtp(TEST_EMAIL, supabase);
  heard = [];
  stop = onPostNews('listen', (...one) => heard.push(one));
  await act(async () => {
    app = create(createElement(Tab));
  });
});
afterEach(async () => {
  stop();
  await act(async () => app.unmount());
  await supabase.auth.signOut({ scope: 'local' });
  await resetListens();
});
afterAll(() => supabase.auth.stopAutoRefresh());

test("a Listen posted behind the tab's back survives its Discard, and stays public", async () => {
  const id = await resultOfATake();
  await postElsewhere(id);
  await act(() => flow.discard());
  expect(await stored()).toEqual([{ id, published: true }]);
  expect(await isPublic(id)).toBe(true);
  expect(flow.step).toEqual({ at: 'posted' });
  expect(flow.discardProblem).toBe('posted');
  expect(heard).toEqual([[id, 'posted']]);
});

test('a private one is deleted', async () => {
  const id = await resultOfATake();
  await act(() => flow.discard());
  expect(await stored()).toEqual([]);
  expect(flow.step).toEqual({ at: 'discarded', left: 'deleted' });
  expect(heard).toEqual([[id, 'deleted']]);
});

test('after a post that could not be confirmed, but worked, Discard takes it off the map', async () => {
  const id = await resultOfATake();
  const realFetch = globalThis.fetch;
  // The post reaches the server, and its answer is lost.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const answer = await realFetch(input, init);
    if (init?.method === 'PATCH') throw new TypeError('Network request failed');
    return answer;
  }) as typeof fetch;
  try {
    await act(() => flow.post());
  } finally {
    globalThis.fetch = realFetch;
  }
  expect(flow.actionProblem).toBe('maybe-posted');
  expect(await isPublic(id)).toBe(true);
  await act(() => flow.discard());
  expect(await stored()).toEqual([]);
  expect(await isPublic(id)).toBe(false);
  expect(flow.step).toEqual({ at: 'discarded', left: 'deleted' });
  expect(heard).toEqual([[id, 'maybe-posted'], [id, 'deleted']]);
});
