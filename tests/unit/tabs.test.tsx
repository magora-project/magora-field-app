import { fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';

// Signed out: nothing here may need a session.
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

const tab = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, tab, `) });

test('five tabs in order', async () => {
  await renderRouter('./app', { initialUrl: '/today' });
  await screen.findByRole('header', { name: 'Today' });
  const labels = screen
    .getAllByRole('button', { name: /, tab, \d of 5$/ })
    .map((button) => within(button).getByText(/./).props.children);
  expect(labels).toEqual(['Today', 'Map', 'Listen', 'Places', 'Journal']);
});

describe('browsing needs no account', () => {
  test.each(['Today', 'Map', 'Places'])('%s opens from its URL', async (name) => {
    const path = `/${name.toLowerCase()}`;
    const app = await renderRouter('./app', { initialUrl: path });
    expect(await screen.findByRole('header', { name })).toBeTruthy();
    expect(app.getPathname()).toBe(path);
  });

  test('Today, Map and Places open from the tab bar', async () => {
    const app = await renderRouter('./app', { initialUrl: '/journal' });
    await screen.findByRole('header', { name: 'Journal' });
    for (const name of ['Today', 'Map', 'Places']) {
      await fireEvent.press(tab(name));
      expect(screen.getByRole('header', { name })).toBeTruthy();
      expect(app.getPathname()).toBe(`/${name.toLowerCase()}`);
    }
  });
});
