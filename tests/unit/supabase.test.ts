import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockGetConfig = jest.fn(() => ({ supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'anon', portalOrigin: 'http://127.0.0.1:8787' }));
jest.mock('../../src/lib/config', () => ({ getConfig: () => mockGetConfig() }));

test('the client uses the checked config and keeps its session in AsyncStorage', async () => {
  const { supabase } = jest.requireActual<typeof import('../../src/lib/supabase')>('../../src/lib/supabase');
  expect(mockGetConfig).toHaveBeenCalledTimes(1);
  expect(supabase.storage.from('b').getPublicUrl('f').data.publicUrl).toMatch(/^http:\/\/127\.0\.0\.1:54321\//);
  const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]', { status: 200 }));
  await supabase.from('t').select();
  expect(new Headers(fetchSpy.mock.lastCall![1]!.headers).get('apikey')).toBe('anon');
  fetchSpy.mockRestore();
  await supabase.auth.getSession();
  expect(AsyncStorage.getItem).toHaveBeenCalledWith(expect.stringContaining('auth-token'));
  await supabase.auth.stopAutoRefresh();
});
