// `npm run smoke:web`: the web build in Chromium, against the local stack
// (`bash scripts/cloud-session-start.sh` first). Not in CI.
import { defineConfig, devices } from '@playwright/test';

import { portalOrigin, supabaseUrl } from './tests/contract/stack';
import { loadLocalEnv } from './tests/setup-env';

loadLocalEnv();
// Both throw unless they name this machine, so nothing is built or requested otherwise.
const backend = {
  EXPO_PUBLIC_APP_ENV: 'local',
  EXPO_PUBLIC_SUPABASE_URL: supabaseUrl(),
  EXPO_PUBLIC_PORTAL_ORIGIN: portalOrigin(),
};

const PORT = 8090;

export default defineConfig({
  testDir: 'tests/smoke',
  testMatch: '**/*.smoke.spec.ts',
  // One stack and one test user.
  workers: 1,
  timeout: 90_000,
  forbidOnly: true,
  outputDir: 'test-results',
  use: {
    ...devices['Pixel 7'],
    baseURL: `http://localhost:${PORT}`,
    permissions: ['microphone', 'geolocation'],
    launchOptions: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  webServer: {
    // A fresh build each time: the backend's address is part of it.
    command: `npx expo export --platform web --output-dir dist && npx expo serve --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    env: { ...backend, CI: '1', EXPO_NO_TELEMETRY: '1' },
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
