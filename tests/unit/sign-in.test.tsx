import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, Text } from 'react-native';

import RootLayout from '../../app/_layout';
import TabsLayout from '../../app/(tabs)/_layout';
import SignIn from '../../app/sign-in';
import { requireSession } from '../../src/lib/auth';

const mockAuth = { signInWithOtp: jest.fn(), verifyOtp: jest.fn() };
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    get auth() {
      return mockAuth;
    },
  },
}));

let tabsMounted = 0;

// The app's own layouts and sign-in screen, with tab screens that show
// whether they were kept: Listen counts presses.
function Tabs() {
  useEffect(() => {
    tabsMounted += 1;
  }, []);
  return <TabsLayout />;
}

function Listen() {
  const [takes, setTakes] = useState(0);
  return (
    <Pressable onPress={() => setTakes(takes + 1)}>
      <Text>takes: {takes}</Text>
    </Pressable>
  );
}

function screenNamed(name: string) {
  return function Placeholder() {
    return <Text>{name} screen</Text>;
  };
}

const routes = {
  // Without the root stack, pushing sign-in would unmount the tabs.
  _layout: RootLayout,
  '(tabs)/_layout': Tabs,
  '(tabs)/today': screenNamed('today'),
  '(tabs)/map': screenNamed('map'),
  '(tabs)/listen': Listen,
  '(tabs)/places': screenNamed('places'),
  '(tabs)/journal': screenNamed('journal'),
  'sign-in': SignIn,
};

const open = (initialUrl = '/sign-in') => renderRouter(routes, { initialUrl });
const button = (name: string) => screen.getByRole('button', { name });
const link = (name: string) => screen.getByRole('link', { name });
const BACK = 'Change email or get a new code';
const ok = { error: null };
const signedIn = { data: { session: { access_token: 'a' } }, error: null };

function deferred() {
  let resolve: (value: unknown) => void = () => {};
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function toCodeStep(email = 'a@example.invalid') {
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.press(button('Send code'));
}

async function signIn(code = '123456') {
  await fireEvent.changeText(screen.getByLabelText('Code'), code);
  await fireEvent.press(button('Sign in'));
}

const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level));

beforeEach(() => {
  tabsMounted = 0;
  mockAuth.signInWithOtp.mockReset().mockResolvedValue(ok);
  mockAuth.verifyOtp.mockReset().mockResolvedValue(signedIn);
  logs.forEach((spy) => spy.mockClear());
});

test('asks for an email, then the code, with the email trimmed and the code without spaces', async () => {
  await open();
  expect(screen.queryByLabelText('Code')).toBeNull();
  await toCodeStep('  a@example.invalid ');
  expect(mockAuth.signInWithOtp).toHaveBeenCalledWith({ email: 'a@example.invalid' });
  expect(screen.queryByLabelText('Email')).toBeNull();
  await signIn(' 123 456 78 ');
  expect(mockAuth.verifyOtp).toHaveBeenCalledWith({ email: 'a@example.invalid', token: '12345678', type: 'email' });
});

test('the inputs tell the keyboard and autofill what they hold', async () => {
  await open();
  expect(screen.getByLabelText('Email').props).toMatchObject({
    keyboardType: 'email-address',
    autoCapitalize: 'none',
    autoCorrect: false,
    autoComplete: 'email',
  });
  await toCodeStep();
  expect(screen.getByLabelText('Code').props).toMatchObject({
    keyboardType: 'number-pad',
    autoComplete: 'one-time-code',
    textContentType: 'oneTimeCode',
    // The keyboard suggests the code only while the field has focus.
    autoFocus: true,
  });
});

test('empty input shows a message and sends nothing', async () => {
  await open();
  await toCodeStep('   ');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter your email address.');
  expect(mockAuth.signInWithOtp).not.toHaveBeenCalled();
  await toCodeStep();
  expect(screen.queryByRole('alert')).toBeNull();
  await signIn('  ');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the code from the email.');
  expect(mockAuth.verifyOtp).not.toHaveBeenCalled();
});

test('a burst of submits sends one request, with the button and links disabled meanwhile', async () => {
  const send = deferred();
  mockAuth.signInWithOtp.mockReturnValue(send.promise);
  await open();
  await fireEvent.changeText(screen.getByLabelText('Email'), 'a@example.invalid');
  // Twice before any re-render, so only a guard set at once can stop the second.
  const { onSubmitEditing } = screen.getByLabelText('Email').props;
  await act(() => {
    onSubmitEditing();
    onSubmitEditing();
  });
  expect(mockAuth.signInWithOtp).toHaveBeenCalledTimes(1);
  expect(button('Send code')).toBeDisabled();
  expect(link('Not now')).toBeDisabled();
  await act(() => send.resolve(ok));

  const verify = deferred();
  mockAuth.verifyOtp.mockReturnValue(verify.promise);
  await fireEvent.changeText(screen.getByLabelText('Code'), '123456');
  const submit = screen.getByLabelText('Code').props.onSubmitEditing;
  await act(() => {
    submit();
    submit();
  });
  expect(mockAuth.verifyOtp).toHaveBeenCalledTimes(1);
  expect(button('Sign in')).toBeDisabled();
  expect(link(BACK)).toBeDisabled();
  await act(() => verify.resolve(signedIn));
});

test.each([
  [new AuthApiError('raw text', 403, 'otp_expired'), 'That code is wrong or has expired. Check it, or get a new one.'],
  [new AuthApiError('raw text', 429, 'over_request_rate_limit'), 'Too many tries. Wait a minute, then try again.'],
  [new AuthApiError('raw text', 400, 'over_email_send_rate_limit'), 'Too many tries. Wait a minute, then try again.'],
  [new AuthApiError('raw text', 429, undefined), 'Too many tries. Wait a minute, then try again.'],
  [new AuthApiError('raw text', 400, 'validation_failed'), 'Check the email address.'],
  [new AuthApiError('raw text', 400, 'email_address_invalid'), 'Check the email address.'],
  [new AuthRetryableFetchError('raw text', 0), 'Cannot connect. Check your connection, then try again.'],
  [new AuthRetryableFetchError('raw text', 503), 'Something went wrong. Try again.'],
  [new Error('raw text'), 'Something went wrong. Try again.'],
])('a failure says what to do, logs nothing and can be retried (%#)', async (error, message) => {
  mockAuth.signInWithOtp.mockResolvedValueOnce({ error });
  await open();
  await toCodeStep();
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(screen.getByRole('alert').props.accessibilityLiveRegion).toBe('polite');
  expect(screen.queryByText(/raw text/)).toBeNull();
  await fireEvent.press(button('Send code'));
  expect(mockAuth.signInWithOtp).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Code')).toBeTruthy();
  logs.forEach((spy) => expect(spy).not.toHaveBeenCalled());
});

test('a refused code stays on the code step, logs nothing and can be retried', async () => {
  mockAuth.verifyOtp.mockResolvedValueOnce({
    data: { session: null },
    error: new AuthApiError('raw text', 403, 'otp_expired'),
  });
  const app = await open();
  await toCodeStep();
  await signIn('000000');
  expect(screen.getByRole('alert')).toHaveTextContent(/wrong or has expired/);
  expect(app.getPathname()).toBe('/sign-in');
  await signIn();
  expect(mockAuth.verifyOtp).toHaveBeenCalledTimes(2);
  expect(app.getPathname()).toBe('/today');
  logs.forEach((spy) => expect(spy).not.toHaveBeenCalled());
});

test('an empty submit while a request is running leaves no message on the next step', async () => {
  const send = deferred();
  mockAuth.signInWithOtp.mockReturnValue(send.promise);
  await open();
  await toCodeStep();
  await fireEvent.changeText(screen.getByLabelText('Email'), '');
  await fireEvent(screen.getByLabelText('Email'), 'submitEditing');
  await act(() => send.resolve(ok));
  expect(screen.getByLabelText('Code')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('VoiceOver hears the message each time', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  announce.mockClear();
  await open();
  await toCodeStep(' ');
  await fireEvent.press(button('Send code'));
  expect(announce.mock.calls).toEqual([['Enter your email address.'], ['Enter your email address.']]);
});

test('VoiceOver stays quiet about a failure that arrives after the person left', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const send = deferred();
  mockAuth.signInWithOtp.mockReturnValue(send.promise);
  await open('/map');
  await act(() => requireSession('/listen'));
  await toCodeStep();
  await act(() => router.back());
  announce.mockClear();
  await act(() => send.resolve({ error: new Error('raw text') }));
  expect(announce).not.toHaveBeenCalled();
});

test('the link back keeps the email and drops the code and message', async () => {
  await open();
  await toCodeStep();
  await signIn('  ');
  await fireEvent.changeText(screen.getByLabelText('Code'), '999');
  await fireEvent.press(link(BACK));
  expect(screen.getByLabelText('Email').props.value).toBe('a@example.invalid');
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.press(button('Send code'));
  expect(mockAuth.signInWithOtp).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Code').props.value).toBe('');
});

test('Not now goes back to the screen that asked', async () => {
  const app = await open('/map');
  await act(() => requireSession('/listen'));
  await fireEvent.press(link('Not now'));
  expect(app.getPathname()).toBe('/map');
});

test('Not now goes to Today when there is nothing to go back to', async () => {
  const app = await open('/sign-in?next=/map');
  await fireEvent.press(link('Not now'));
  expect(app.getPathname()).toBe('/today');
});

test('requireSession passes where to go on to the sign-in screen', async () => {
  const app = await open('/today');
  await act(() => requireSession('/places?id=7&q=a b'));
  expect(app.getPathname()).toBe('/sign-in');
  expect(app.getSearchParams()).toEqual({ next: '/places?id=7&q=a b' });
});

test('signing in returns to the tabs that were there, with their state', async () => {
  const app = await open('/listen');
  await fireEvent.press(screen.getByText('takes: 0'));
  await act(() => router.navigate('/today'));
  await act(() => requireSession('/listen'));
  await toCodeStep();
  await signIn();
  expect(app.getPathname()).toBe('/listen');
  expect(screen.getByText('takes: 1')).toBeTruthy();
  expect(tabsMounted).toBe(1);
  const stack = app.getRouterState()!.routes[0].state!.routes;
  expect(stack.map((route) => route.name)).toEqual(['(tabs)']);
});

test.each([
  ['/sign-in?next=/map', '/map'],
  ['/sign-in', '/today'],
  ['/sign-in?next=//evil.example', '/today'],
  ['/sign-in?next=%2Fsign-in', '/today'],
])('opened by the link %s, signing in replaces it with %s', async (url, path) => {
  const app = await open(url);
  await toCodeStep();
  await signIn();
  expect(app.getPathname()).toBe(path);
  expect(app.getRouterState()!.routes[0].state!.routes.map((route) => route.name)).toEqual(['(tabs)']);
});

test('a result that arrives after the person left does not navigate', async () => {
  const verify = deferred();
  mockAuth.verifyOtp.mockReturnValue(verify.promise);
  const app = await open('/map');
  await act(() => requireSession('/listen'));
  await toCodeStep();
  await signIn();
  // The system back gesture still works while the button is disabled.
  await act(() => router.back());
  // A second sign-in screen is what the late result would close.
  await act(() => requireSession('/places'));
  await act(() => verify.resolve(signedIn));
  expect(app.getPathname()).toBe('/sign-in');
});
