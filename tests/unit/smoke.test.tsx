import { renderRouter, screen } from 'expo-router/testing-library';

// The client needs a configured stack. No one is signed in, and nothing answers.
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      getSession: () => new Promise(() => {}),
    },
  },
}));

test('launch URL lands on Today', async () => {
  const app = await renderRouter('./app', { initialUrl: '/' });
  expect(await screen.findByRole('header', { name: 'Today' })).toBeTruthy();
  expect(app.getPathname()).toBe('/today');
});
