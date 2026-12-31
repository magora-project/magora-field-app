// The Journal tab in the real web build, against the local stack, as a new person: signing in
// from it, each kind of Listen, posting one, and discarding one.
import { randomUUID } from 'crypto';

import { expect, type Page, test } from '@playwright/test';

import { localClient, readOtpFromMailpit, resetListens, serviceClient } from '../contract/stack';
import { inFront } from './inFront';

const WREN = { common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.8 };
const OWL = { common_name: 'Elf Owl', scientific_name: 'Micrathene whitneyi', confidence: 0.9 };

let email: string;
test.beforeEach(async () => {
  await resetListens();
  email = `new-${Date.now()}@example.invalid`;
});
/** By address, so that it is found however far the test got. */
async function account(): Promise<string | undefined> {
  for (let page = 1; ; page++) {
    const { data, error } = await serviceClient().auth.admin.listUsers({ page, perPage: 100 });
    if (error) throw error;
    const user = data.users.find((one) => one.email === email);
    if (user || data.users.length < 100) return user?.id;
  }
}
test.afterEach(async () => {
  // Its Listens and outings go with it.
  const id = await account();
  if (!id) return;
  const { error } = await serviceClient().auth.admin.deleteUser(id);
  if (error) throw error;
});

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).or(page.getByRole('link', { name, exact: true })).first();

async function signInFromJournal(page: Page) {
  await page.goto('/');
  await tab(page, 'Journal').click();
  await expect(page.getByText('Sign in to see your own Listens here, posted or private.')).toBeVisible();
  await button(page, 'Sign in').click();
  await page.getByLabel('Email').fill(email);
  await button(page, 'Send code').click();
  await page.getByLabel('Code').fill(await readOtpFromMailpit(email));
  await button(page, 'Sign in').click();
  await expect(page).toHaveURL(/\/journal$/);
}

/** One more Listen of the new person's, as the worker leaves it. `minutes`: its age. */
async function addListen(minutes: number, over: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const { error } = await serviceClient().from('mobile_detections').insert({
    id,
    user_id: await account(),
    detected_at: new Date(Date.now() - minutes * 60_000).toISOString(),
    lat: 29.25123,
    lon: -103.24987,
    status: 'complete',
    published: false,
    species: [WREN],
    observer_notes: 'a private note',
    ...over,
  });
  if (error) throw error;
  return id;
}

async function isPublic(id: string) {
  const { data, error } = await localClient().from('public_mobile_detections').select('id').eq('id', id);
  if (error) throw error;
  return data.length === 1;
}

test('sign in from Journal, post one Listen, and see it on Today and the Map', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PATCH') posts.push(request.postData() ?? '');
  });
  await signInFromJournal(page);
  await expect(page.getByText('You have no Listens yet.')).toBeVisible();

  const outing = randomUUID();
  const session = await serviceClient().from('listen_sessions').insert({ id: outing, user_id: await account() });
  if (session.error) throw session.error;
  const draft = await addListen(10, { species: [OWL] });
  await addListen(20, { session_id: outing });
  await addListen(30, { status: 'failed', species: null });
  // Both are read before the post, so that only a new read can have it.
  await tab(page, 'Map').click();
  await expect(inFront(page, '3 places, 6 Listens')).toBeVisible();
  await tab(page, 'Today').click();
  // Once its feed is there: while it loads, nothing is.
  await expect(inFront(page, 'Newest Listens, from anyone')).toBeVisible();
  await expect(inFront(page, 'Elf Owl')).toHaveCount(0);

  await tab(page, 'Journal').click();
  await expect(page.getByText('You have 3 Listens.')).toBeVisible();
  await expect(page.getByText(/a private note|29\.25|103\.2/)).toHaveCount(0);
  await expect(button(page, /^Post /)).toHaveCount(1);
  const ask = button(page, /^Post Elf Owl, \d+ min ago$/);
  await ask.click();
  const sheet = page.getByRole('dialog', { name: 'Post this Listen?' });
  await expect(sheet.getByRole('heading')).toBeFocused();
  await expect(sheet.getByText('Post to the map? Your pin is rounded to about a block.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(ask).toBeFocused();
  expect(posts).toEqual([]);
  expect(await isPublic(draft)).toBe(false);

  await ask.click();
  await page.waitForTimeout(600);
  await button(page, 'Post to the map').dblclick();
  await expect(page.getByRole('heading', { name: 'Posted' })).toBeFocused();
  expect(posts).toEqual(['{"published":true}']);
  expect(await isPublic(draft)).toBe(true);
  await page.waitForTimeout(600);
  await button(page, 'Done').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Posted: anyone can see it.')).toBeVisible();
  await expect(page.locator(':focus')).toContainText('Elf Owl');
  await expect(button(page, /^Post /)).toHaveCount(0);

  await tab(page, 'Today').click();
  await expect(inFront(page, 'Elf Owl')).toBeVisible();
  await tab(page, 'Map').click();
  await expect(inFront(page, 'Elf Owl')).toBeVisible();
});

test('a post whose answer is lost is found by reading the list again', async ({ page }) => {
  await signInFromJournal(page);
  await expect(page.getByText('You have no Listens yet.')).toBeVisible();
  const draft = await addListen(10);
  await tab(page, 'Today').click();
  await tab(page, 'Journal').click();
  const listens = /\/rest\/v1\/mobile_detections/;
  let offline = false;
  await page.route(listens, async (route) => {
    if (route.request().method() === 'PATCH') {
      // It reaches the server, and the answer does not reach the phone.
      await route.fetch();
      offline = true;
      return route.abort();
    }
    return offline ? route.abort() : route.continue();
  });
  await button(page, /^Post /).click();
  await page.waitForTimeout(600);
  await button(page, 'Post to the map').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('alert')).toContainText('it may be on the map');
  expect(await isPublic(draft)).toBe(true);
  await button(page, 'Close').click();
  await expect(page.getByText(/^The last try to post it got no answer/)).toBeVisible();
  await page.unroute(listens);
  await button(page, 'Try again').click();
  await expect(page.getByText('Posted: anyone can see it.')).toBeVisible();
});

test('discard from the Journal', async ({ page }) => {
  const deletes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'DELETE') deletes.push(request.url());
  });
  await signInFromJournal(page);
  await expect(page.getByText('You have no Listens yet.')).toBeVisible();
  const owl = await addListen(10, { species: [OWL] });
  const wren = await addListen(20);
  await tab(page, 'Today').click();
  await tab(page, 'Journal').click();
  await expect(page.getByText('You have 2 Listens.')).toBeVisible();

  const ask = button(page, /^Discard Elf Owl, \d+ min ago$/);
  await ask.click();
  const sheet = page.getByRole('dialog', { name: 'Discard this Listen?' });
  await expect(sheet.getByRole('heading')).toBeFocused();
  await expect(sheet.getByText(/It cannot be undone\./)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(ask).toBeFocused();
  expect(deletes).toEqual([]);

  await ask.click();
  await page.waitForTimeout(600);
  await sheet.getByRole('button', { name: 'Discard', exact: true }).dblclick();
  await expect(page.getByRole('heading', { name: 'Discarded' })).toBeFocused();
  expect(deletes).toHaveLength(1);
  await page.waitForTimeout(600);
  await button(page, 'Done').click();
  await expect(page.getByText('You have 1 Listen.')).toBeVisible();
  await expect(page.getByText('Elf Owl')).toHaveCount(0);
  await expect(page.getByText('Cactus Wren')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Journal' })).toBeFocused();
  const { data, error } = await serviceClient().from('mobile_detections').select('id').in('id', [owl, wren]);
  expect(error).toBeNull();
  expect(data).toEqual([{ id: wren }]);
});
