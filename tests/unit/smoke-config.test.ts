// `npm run smoke:web` builds and drives the app against the backend named in the
// environment, so its config must refuse any other machine before that begins.
// Playwright refuses to be loaded twice in one process.
jest.mock('@playwright/test', () => ({ defineConfig: (config: unknown) => config, devices: {} }));
jest.mock('../setup-env', () => ({ loadLocalEnv: () => {} }));

const saved = { ...process.env };
const LOCAL = {
  EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  EXPO_PUBLIC_PORTAL_ORIGIN: 'http://127.0.0.1:8787',
};

function load(env: Partial<typeof LOCAL>) {
  Object.assign(process.env, LOCAL, env);
  let config: { webServer?: { env?: Record<string, string>; reuseExistingServer?: boolean } } = {};
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh load each time
    config = require('../../playwright.config').default;
  });
  return config;
}

afterEach(() => {
  process.env = { ...saved };
});

test('the build gets the local backend', () => {
  expect(load({}).webServer?.env).toMatchObject({ ...LOCAL, EXPO_PUBLIC_APP_ENV: 'local' });
  // A server already running could have been built for another backend.
  expect(load({}).webServer?.reuseExistingServer).toBe(false);
});

test.each([
  ['Supabase', { EXPO_PUBLIC_SUPABASE_URL: 'https://project.supabase.co' }],
  ['a look-alike host', { EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1.example.com' }],
  ['the network', { EXPO_PUBLIC_SUPABASE_URL: 'http://192.168.1.20:54321' }],
  ['the portal', { EXPO_PUBLIC_PORTAL_ORIGIN: 'https://portal.example.com' }],
])('refuses a backend that is not this machine: %s', (_case, env) => {
  expect(() => load(env)).toThrow(/is not the local/);
});
