import { AuthApiError, type Session } from '@supabase/supabase-js';
import { act, renderHook } from '@testing-library/react-native';

import { safeNext, sendCode, useSession, verifyCode } from '../../src/lib/auth';

const mockAuth = {
  signInWithOtp: jest.fn(),
  verifyOtp: jest.fn(),
  onAuthStateChange: jest.fn(),
};
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    get auth() {
      return mockAuth;
    },
  },
}));

const session = { access_token: 'a' } as Session;
const refused = new AuthApiError('nope', 403, 'otp_expired');

beforeEach(() => jest.resetAllMocks());

test('sendCode asks Supabase for a code and passes its error on', async () => {
  mockAuth.signInWithOtp.mockResolvedValueOnce({ error: null });
  await sendCode('a@example.invalid');
  expect(mockAuth.signInWithOtp).toHaveBeenCalledWith({ email: 'a@example.invalid' });
  mockAuth.signInWithOtp.mockResolvedValueOnce({ error: refused });
  await expect(sendCode('a@example.invalid')).rejects.toBe(refused);
});

test('verifyCode returns the session, and throws without one', async () => {
  mockAuth.verifyOtp.mockResolvedValueOnce({ data: { session }, error: null });
  await expect(verifyCode('a@example.invalid', '123456')).resolves.toBe(session);
  expect(mockAuth.verifyOtp).toHaveBeenCalledWith({ email: 'a@example.invalid', token: '123456', type: 'email' });
  mockAuth.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: refused });
  await expect(verifyCode('a@example.invalid', '1')).rejects.toBe(refused);
  mockAuth.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: null });
  await expect(verifyCode('a@example.invalid', '1')).rejects.toThrow('no session');
});

test('useSession follows the auth state until it unmounts', async () => {
  const unsubscribe = jest.fn();
  let emit: (event: string, next: Session | null) => void = () => {};
  mockAuth.onAuthStateChange.mockImplementation((callback) => {
    emit = callback;
    return { data: { subscription: { unsubscribe } } };
  });
  const hook = await renderHook(() => useSession());
  expect(hook.result.current).toBeNull();
  await act(() => emit('INITIAL_SESSION', session));
  expect(hook.result.current).toBe(session);
  await act(() => emit('SIGNED_OUT', null));
  expect(hook.result.current).toBeNull();
  expect(unsubscribe).not.toHaveBeenCalled();
  await hook.unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

test.each([
  ['/today', '/today'],
  ['/listen', '/listen'],
  ['/places?id=7&q=a%20b', '/places?id=7&q=a%20b'],
  ['/map?x=1#frag', '/map?x=1'],
  ['/journal/../map', '/map'],
  ['/map?from=//evil.example', '/map?from=//evil.example'],
  ['/map\n', '/map'],
  ['/map\u0000', '/map'],
  ['/place/20000000-0000-4000-8000-00000000000a', '/place/20000000-0000-4000-8000-00000000000a'],
  ['/place/20000000-0000-4000-8000-00000000000A?id=x&next=//evil.example#y', '/place/20000000-0000-4000-8000-00000000000A'],
])('safeNext keeps the in-app path %j', (next, expected) => {
  expect(safeNext(next)).toBe(expected);
});

test.each([
  undefined,
  ['/map'],
  '',
  'map',
  'https://evil.example/map',
  'magora://map',
  'javascript:alert(1)',
  '//evil.example',
  '///evil.example',
  '/\\evil.example',
  '/map\\x',
  '/\t/evil.example',
  '/',
  '/nope',
  '/map/nope',
  '/mapx',
  '/(tabs)/map',
  '/map\u007f',
  '/..//evil.example',
  '/.//evil.example',
  '/%2e%2e//evil.example',
  '/%',
  '/%zz',
  '/sign-in',
  '/sign-in/',
  '/sign-in?next=/map',
  '/sign-in#x',
  '/SIGN-IN',
  '/sign%2Din',
  '/%73ign-in',
  '/(tabs)/sign-in',
  '/%28tabs%29/sign-in',
  '/(a)/(b)/sign-in/',
  '/map/../sign-in',
  '/%2Fsign-in',
  '/sign-in%2F',
  '/place',
  '/place/',
  '/place/nope',
  '/PLACE/20000000-0000-4000-8000-00000000000a',
  '/place/[id]',
  '/place/20000000-0000-4000-8000-00000000000',
  '/place/20000000-0000-4000-8000-00000000000a/',
  '/place/20000000-0000-4000-8000-00000000000a/more',
  '/place/20000000-0000-4000-8000-00000000000a%2F..%2Fsign-in',
  '/place/20000000-0000-4000-8000-00000000000a/../../sign-in',
  '//place/20000000-0000-4000-8000-00000000000a',
  'https://evil.example/place/20000000-0000-4000-8000-00000000000a',
  '/map/place/20000000-0000-4000-8000-00000000000a',
])('safeNext sends %j to Today', (next) => {
  expect(safeNext(next)).toBe('/today');
});
