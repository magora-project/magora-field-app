// The Today tab in the real web build, against the local stack: the first thing a person sees.
import { expect, type Page, test } from '@playwright/test';

import { resetListens, SEEDED_LISTEN_IDS, seededAt, serviceClient, signInWithEmailOtp, supabaseUrl, TEST_EMAIL } from '../contract/stack';

test.beforeEach(() => resetListens());

const END = 'That is the end. There are no older Listens to show.';

test('the app opens on Today, signed out: the newest Listens, and nothing asked for', async ({ page }) => {
  const reads: string[] = [];
  const asked: string[] = [];
  await page.exposeFunction('noteAsked', (what: string) => asked.push(what));
  await page.addInitScript(() => {
    const note = (what: string) => (window as unknown as { noteAsked: (what: string) => void }).noteAsked(what);
    navigator.geolocation.getCurrentPosition = () => note('location');
    navigator.geolocation.watchPosition = () => (note('location'), 0);
    navigator.mediaDevices.getUserMedia = () => (note('microphone'), Promise.reject(new Error('no')));
  });
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/rest/v1/')) reads.push(pathname.slice('/rest/v1/'.length));
  });

  await page.goto('/');
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Newest Listens, from anyone' })).toBeVisible();
  await expect(page.getByText('Canyon Towhee')).toBeVisible();
  // The newest was a day old when the stack was seeded, which may be a while ago. Rounded as `ago` does.
  const hours = Math.round((Date.now() - (await seededAt(SEEDED_LISTEN_IDS[0]))) / 3_600_000);
  await expect(page.getByText(`Listen · ${Math.round(hours / 24)}d ago · @fieldtest`)).toBeVisible();
  await expect(page.getByText(END)).toBeVisible();
  expect(reads.sort()).toEqual(['public_listen_sessions', 'public_mobile_detections']);
  expect(asked).toEqual([]);
  // No position, not even the rounded one.
  await expect(page.getByText(/29\.|103\./)).toHaveCount(0);
});

test('Today says when it cannot load, or only in part, and recovers', async ({ page }) => {
  const sessions = /\/rest\/v1\/public_listen_sessions/;
  const backend = /\/rest\/v1\//;
  await page.route(backend, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText('Today could not be loaded. Check your connection, then try again.');
  await page.unroute(backend);
  await page.route(sessions, (route) => route.fulfill({ status: 500, json: { message: 'no' } }));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toHaveText('Some Listens may be missing. Magora had a problem. Try again in a while.');
  await expect(page.getByText('Canyon Towhee')).toBeVisible();
  await expect(page.getByText(END)).toHaveCount(0);
  await page.unroute(sessions);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(END)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

/** Has the app start signed in, as for a returning person. Returns the account. */
async function startSignedIn(page: Page, email = TEST_EMAIL): Promise<string> {
  const session = await signInWithEmailOtp(email);
  // Where supabase-js keeps a session on web.
  const key = `sb-${new URL(supabaseUrl()).hostname.split('.')[0]}-auth-token`;
  await page.addInitScript(([name, value]) => localStorage.setItem(name, value), [key, JSON.stringify(session)]);
  return session.user.id;
}

test('signed in: who was heard at the place they follow, and back from its page', async ({ page }) => {
  const reads: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/rest/v1/public_')) reads.push(pathname);
  });
  await startSignedIn(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Places you follow, last 7 days' })).toBeVisible();
  await expect(page.getByRole('link', { name: /at Cottonwood Wash/ })).toHaveCount(3);
  await expect(page.getByRole('link', { name: /^Cactus Wren at Cottonwood Wash, 4 times, last / })).toBeVisible();
  await expect(page.getByText('That is the end of the last 7 days.')).toBeVisible();
  // The public feed was never even asked for.
  expect(reads).toEqual([]);
  await page.getByRole('link', { name: /^Vermilion Flycatcher at Cottonwood Wash, once, / }).click();
  await expect(page.getByRole('heading', { name: 'Cottonwood Wash' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/today$/);
});

test("signed in with no follows: everyone's Listens, and how to follow a place", async ({ page }) => {
  const id = await startSignedIn(page, `new-${Date.now()}@example.invalid`);
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Newest Listens, from anyone' })).toBeVisible();
    await expect(page.getByText(/^These are from everyone, not from places you follow\./)).toBeVisible();
    await expect(page.getByText('Canyon Towhee')).toBeVisible();
    await page.getByRole('button', { name: 'Open the map' }).click();
    await expect(page).toHaveURL(/\/map$/);
  } finally {
    await serviceClient().auth.admin.deleteUser(id);
  }
});
