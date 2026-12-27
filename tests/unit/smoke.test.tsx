import { renderRouter, screen } from 'expo-router/testing-library';

// The sign-in route builds the Supabase client, which needs a configured stack.
jest.mock('../../src/lib/supabase', () => ({ supabase: { auth: {} } }));

test('launch URL lands on Today', async () => {
  const app = await renderRouter('./app', { initialUrl: '/' });
  expect(await screen.findByRole('header', { name: 'Today' })).toBeTruthy();
  expect(app.getPathname()).toBe('/today');
});
