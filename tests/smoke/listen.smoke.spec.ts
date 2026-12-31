// The Listen loop in the real web build: a fake microphone and a fixed location, but the
// app's own recorder, data module and sign-in, against the local stack and its fake worker.
//
// It cannot show that insights work on web: the fake portal allows other origins, and the
// real one does not.
import { expect, type Page, test } from '@playwright/test';

import {
  clearMail,
  listTestAudio,
  localClient,
  readOtpFromMailpit,
  resetListens,
  serviceClient,
  signInWithEmailOtp,
  sleep,
  supabaseUrl,
  TEST_EMAIL,
  TEST_LAT,
  TEST_LON,
} from '../contract/stack';
import { front, inFront } from './inFront';

const TAKE_MS = 16_000;
const LOOPBACK = ['localhost', '127.0.0.1'];

test.use({ geolocation: { latitude: TEST_LAT, longitude: TEST_LON } });

let elsewhere: string[];

test.beforeEach(async ({ page }) => {
  await resetListens();
  elsewhere = [];
  await page.route(
    (url) => /^https?:$/.test(url.protocol) && !LOOPBACK.includes(url.hostname),
    (route) => {
      elsewhere.push(new URL(route.request().url()).hostname);
      return route.abort();
    },
  );
  await page.goto('/');
});

test.afterEach(() => {
  expect(elsewhere, 'the app may only reach this machine').toEqual([]);
});

test.afterAll(() => resetListens());

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function signIn(page: Page) {
  await clearMail(TEST_EMAIL);
  // Auth sends one code a second to an address.
  await sleep(1_100);
  await page.getByLabel('Email').fill(TEST_EMAIL);
  await button(page, 'Send code').click();
  await page.getByLabel('Code').fill(await readOtpFromMailpit(TEST_EMAIL));
  await button(page, 'Sign in').click();
}

async function record(page: Page) {
  await button(page, 'Start listening').click();
  await expect(page.getByRole('heading', { name: 'Listening' })).toBeVisible();
  await page.waitForTimeout(TAKE_MS);
  await button(page, 'Stop').click();
}

const openListen = (page: Page) => page.getByRole('tab', { name: 'Listen' }).or(page.getByRole('link', { name: 'Listen' })).first().click();

/** The test's own rows, read past row level security. */
async function madeListens() {
  const { data, error } = await serviceClient()
    .from('mobile_detections')
    .select('id, lat, lon, status, published, audio_path, detected_at, device_info')
    .gte('synced_at', new Date(Date.now() - 120_000).toISOString());
  if (error) throw error;
  return data;
}

async function publicListen(id: string) {
  const { data, error } = await localClient().from('public_mobile_detections').select('*').eq('id', id);
  if (error) throw error;
  return data;
}

test('listen loop on web', async ({ page }) => {
  await openListen(page);
  const began = Date.now();
  await record(page);
  // Signed out: the take waits, and goes on by itself after sign-in (Review Focus 4).
  expect(await madeListens()).toEqual([]);
  await button(page, 'Sign in').click();
  await signIn(page);

  await expect(page.getByRole('heading', { name: '1 voice at this spot' })).toBeVisible({ timeout: 20_000 });
  await expect(inFront(page, 'Cactus Wren')).toBeVisible();
  await expect(page.getByText('The wash is busy this morning.')).toBeVisible();

  const [row, ...others] = await madeListens();
  expect(others).toEqual([]);
  expect(row).toMatchObject({ lat: TEST_LAT, lon: TEST_LON, status: 'complete', published: false });
  expect(Math.abs(Date.parse(row.detected_at) - began)).toBeLessThan(10_000);
  expect(row.device_info).toEqual({ tz_offset: await page.evaluate(() => new Date().getTimezoneOffset()) });
  // A real recording arrived, not an empty one.
  const audio = await serviceClient().storage.from('temp-audio').download(row.audio_path);
  expect(audio.data!.size).toBeGreaterThan(10_000);
  expect(await listTestAudio()).toEqual([row.audio_path]);
  // Not public before the tap.
  expect(await publicListen(row.id)).toEqual([]);

  await button(page, 'Post to the map').click();
  await expect(page.getByRole('heading', { name: 'Posted' })).toBeVisible();
  const [posted] = await publicListen(row.id);
  expect(posted).toMatchObject({ lat: 29.251, lon: -103.25 });
  expect(posted.species[0].common_name).toBe('Cactus Wren');
});

/** Signs in without the screens, and goes to the Listen tab. */
async function openSignedIn(page: Page) {
  const session = await signInWithEmailOtp(TEST_EMAIL);
  // Where supabase-js keeps a session on web.
  const key = `sb-${new URL(supabaseUrl()).hostname.split('.')[0]}-auth-token`;
  await page.evaluate(([name, value]) => localStorage.setItem(name, value), [key, JSON.stringify(session)]);
  await page.reload();
  await openListen(page);
}

test('a signed-in take can be discarded', async ({ page }) => {
  await openSignedIn(page);
  await record(page);
  await expect(page.getByRole('heading', { name: '1 voice at this spot' })).toBeVisible({ timeout: 20_000 });
  await button(page, 'Discard').click();
  await expect(page.getByRole('heading', { name: 'Discarded' })).toBeVisible();
  expect(await madeListens()).toEqual([]);
});

test('a take that was posted somewhere else is not discarded', async ({ page }) => {
  await openSignedIn(page);
  await record(page);
  await expect(page.getByRole('heading', { name: '1 voice at this spot' })).toBeVisible({ timeout: 20_000 });
  const [{ id }] = await madeListens();
  // As from the portal: this tab still offers it as private.
  const { error } = await serviceClient().from('mobile_detections').update({ published: true }).eq('id', id);
  expect(error).toBeNull();
  await expect(button(page, 'Keep it private')).toBeVisible();
  await button(page, 'Discard').click();
  await expect(page.getByRole('heading', { name: 'Posted' })).toBeVisible();
  await expect(page.getByText('This Listen is posted, so it was not discarded.')).toBeVisible();
  await expect(button(page, 'Discard')).toHaveCount(0);
  expect(await publicListen(id)).toHaveLength(1);
});

test('every tab renders', async ({ page }) => {
  for (const name of ['Today', 'Map', 'Listen', 'Places', 'Journal']) {
    await page.getByRole('tab', { name }).or(page.getByRole('link', { name, exact: true })).first().click();
    await expect(page).toHaveURL(new RegExp(`/${name.toLowerCase()}$`));
    // On the screen in front: the tabs visited before stay in the page behind it.
    await expect(page.getByRole('heading', { name, exact: true }).and(front(page))).toBeVisible();
  }
});
