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

// A fresh copy of the client module, as it loads on `os`.
function loadOn(os: 'ios' | 'android' | 'web') {
  jest.resetModules();
  const { AppState, Platform } = jest.requireActual<typeof import('react-native')>('react-native');
  jest.replaceProperty(Platform, 'OS', os);
  const listen = jest.spyOn(AppState, 'addEventListener');
  listen.mockClear();
  const { supabase } = jest.requireActual<typeof import('../../src/lib/supabase')>('../../src/lib/supabase');
  const start = jest.spyOn(supabase.auth, 'startAutoRefresh').mockResolvedValue();
  const stop = jest.spyOn(supabase.auth, 'stopAutoRefresh').mockResolvedValue();
  return { listen, start, stop };
}

test.each(['ios', 'android'] as const)('on %s the token refreshes only while the app is in front', (os) => {
  const { listen, start, stop } = loadOn(os);
  expect(listen).toHaveBeenCalledWith('change', expect.any(Function));
  const change = listen.mock.lastCall![1];
  change('active');
  expect([start.mock.calls.length, stop.mock.calls.length]).toEqual([1, 0]);
  change('background');
  change('inactive');
  expect([start.mock.calls.length, stop.mock.calls.length]).toEqual([1, 2]);
});

test('on web supabase-js follows the page itself, so the app adds no listener', () => {
  const { listen } = loadOn('web');
  expect(listen).not.toHaveBeenCalled();
});
