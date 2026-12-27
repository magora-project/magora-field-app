/**
 * @jest-environment node
 */
// The app's own client (src/lib/supabase.ts), built from `.env.local` through
// the config guard, against the local stack. AsyncStorage is a native module, so
// an in-memory one stands in for it here.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { supabase } from '../../src/lib/supabase';
import { signInWithEmailOtp, supabaseUrl, TEST_EMAIL } from './stack';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: async (key: string) => store.get(key) ?? null,
      setItem: async (key: string, value: string) => void store.set(key, value),
      removeItem: async (key: string) => void store.delete(key),
      getAllKeys: async () => [...store.keys()],
    },
  };
});

// React Native does not load in plain Node; the client only reads these two.
jest.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: { addEventListener: () => {} } }));

jest.setTimeout(60_000);

// getConfig allows a remote host in a staging build. These tests may only ever
// touch the local stack, so stop before any request if the URL is not loopback.
beforeAll(() => {
  supabaseUrl();
});

afterAll(async () => {
  await supabase.auth.signOut({ scope: 'local' });
  await supabase.auth.stopAutoRefresh();
});

test('the app client reads the local stack without an account', async () => {
  const { data, error } = await supabase.from('public_mobile_detections').select('id').limit(1);
  expect(error).toBeNull();
  expect(data).toHaveLength(1);
});

test('the app client keeps its session in AsyncStorage', async () => {
  expect(await AsyncStorage.getAllKeys()).toEqual([]);
  const session = await signInWithEmailOtp(TEST_EMAIL, supabase);
  const keys = await AsyncStorage.getAllKeys();
  expect(keys).toHaveLength(1);
  // Compared as booleans, so a failure never prints a token.
  const stored = JSON.parse((await AsyncStorage.getItem(keys[0])) ?? '{}') as { access_token?: string };
  expect(stored.access_token === session.access_token).toBe(true);
});
