/**
 * @jest-environment node
 */
// The app's sign-in calls (src/lib/auth.ts) against the local stack.
import { sendCode, verifyCode } from '../../src/lib/auth';
import { supabase } from '../../src/lib/supabase';
import { clearMail, isOtpRateLimit, readOtpFromMailpit, sleep, supabaseUrl, TEST_EMAIL } from './stack';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
// React Native and the router do not load in plain Node, and no call here uses them.
jest.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: { addEventListener: () => {} } }));
jest.mock('expo-router', () => ({ router: {} }));

jest.setTimeout(60_000);

// Stop before any request if the URL is not the local stack.
beforeAll(() => {
  supabaseUrl();
});

afterAll(async () => {
  await supabase.auth.signOut({ scope: 'local' });
  await supabase.auth.stopAutoRefresh();
});

/** Sends a code and reads it, waiting out the stack's one-a-second send limit. */
async function freshCode(): Promise<string> {
  await clearMail(TEST_EMAIL);
  for (let tries = 0; ; tries++) {
    try {
      await sendCode(TEST_EMAIL);
      break;
    } catch (error) {
      if (tries >= 5 || !isOtpRateLimit(error as { status?: number; message: string })) throw error;
      await sleep(1_100);
    }
  }
  return readOtpFromMailpit(TEST_EMAIL);
}

// The sign-in screen words its messages from these codes.
test('a wrong code is refused as otp_expired', async () => {
  const code = await freshCode();
  await expect(verifyCode(TEST_EMAIL, code === '000000' ? '111111' : '000000')).rejects.toMatchObject({
    code: 'otp_expired',
  });
});

test('a bad address is refused as validation_failed', async () => {
  await expect(sendCode('not-an-address')).rejects.toMatchObject({ code: 'validation_failed' });
});

test('email code signs in', async () => {
  const session = await verifyCode(TEST_EMAIL, await freshCode());
  expect(session.user.email).toBe(TEST_EMAIL);
  expect(Boolean(session.access_token)).toBe(true);
});
