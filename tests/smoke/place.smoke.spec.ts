// A place in the real web build, against the local stack: from the map and back, by a link,
// and following it as a new person, who signs in and claims a handle on the way.
import { expect, type Page, test } from '@playwright/test';

import { readOtpFromMailpit, serviceClient } from '../contract/stack';

const WASH = '20000000-0000-4000-8000-000000000001';
const newEmail = () => `new-${Date.now()}@example.invalid`;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** The test server answers only `/`, so the address is set there before the app starts and reads it. */
async function openLink(page: Page, path: string) {
  await page.addInitScript(() => {
    const link = new URLSearchParams(location.search).get('link');
    if (link) history.replaceState(null, '', link);
  });
  await page.goto(`/?link=${encodeURIComponent(path)}`);
}

async function openMap(page: Page) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Map' }).or(page.getByRole('link', { name: 'Map' })).first().click();
}

test('from the map to a place and back, signed out', async ({ page }) => {
  await openMap(page);
  await page.getByRole('link', { name: /Cottonwood Wash/ }).click();
  await expect(page).toHaveURL(new RegExp(`/place/${WASH}$`));
  await expect(page.getByRole('heading', { name: 'Cottonwood Wash' })).toBeVisible();
  await expect(page.getByText('4 times')).toBeVisible();
  await expect(page.getByText('2 times')).toBeVisible();
  await expect(page.getByText('Once')).toBeVisible();
  await button(page, 'Back').click();
  await expect(page).toHaveURL(/\/map$/);
  await expect(page.getByText('3 places, 6 Listens')).toBeVisible();
});

test('by a link: a place, a bad id, a place that is not there, and no connection', async ({ page }) => {
  await openLink(page, `/place/${WASH}`);
  await expect(page.getByRole('heading', { name: 'Cottonwood Wash' })).toBeVisible();
  await button(page, 'Back').click();
  await expect(page.getByRole('heading', { name: 'Map' })).toBeVisible();

  await openLink(page, '/place/nope');
  await expect(page.getByRole('alert')).toContainText('This link does not lead to a place.');
  await openLink(page, `/place/${WASH.slice(0, -2)}ff`);
  await expect(page.getByRole('alert')).toContainText('Magora has no place at this link.');

  const backend = /\/rest\/v1\//;
  await page.route(backend, (route) => route.abort());
  await openLink(page, `/place/${WASH}`);
  await expect(page.getByRole('alert')).toContainText('This place could not be loaded. Check your connection');
  await page.unroute(backend);
  await button(page, 'Try again').click();
  await expect(page.getByRole('heading', { name: 'Cottonwood Wash' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a new person signs in, claims a handle and follows the place, once', async ({ page }) => {
  const email = newEmail();
  const handle = 'nb' + Date.now().toString(36);
  const follows: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/journal_follows')) follows.push(request.url());
  });
  await openMap(page);
  await page.getByRole('link', { name: /Cottonwood Wash/ }).click();
  await button(page, 'Follow this place').click();
  await page.getByLabel('Email').fill(email);
  await button(page, 'Send code').click();
  await page.getByLabel('Code').fill(await readOtpFromMailpit(email));
  await button(page, 'Sign in').click();
  try {
    // Back at this place, which nothing has followed yet.
    await expect(page).toHaveURL(new RegExp(`/place/${WASH}$`));
    await button(page, 'Follow this place').click();
    const sheet = page.getByRole('dialog', { name: 'Pick a handle to follow places' });
    await expect(sheet.getByRole('heading')).toBeFocused();
    await expect(sheet.getByText(/^Your handle is public\./)).toBeVisible();

    // Escape closes it, and the focus is back where it was.
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(button(page, 'Follow this place')).toBeFocused();
    expect(follows).toEqual([]);

    await button(page, 'Follow this place').click();
    await page.getByRole('textbox', { name: 'Handle' }).fill('fieldtest');
    await button(page, 'Claim handle and follow').click();
    await expect(sheet.getByRole('alert')).toContainText('That handle is already taken.');
    await page.getByRole('textbox', { name: 'Handle' }).fill(handle);
    await button(page, 'Claim handle and follow').dblclick();
    await expect(page.getByText('You follow this place.')).toBeVisible();
    await expect(page.getByText(`Your handle is @${handle}.`)).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await expect(button(page, 'Stop following')).toBeFocused();
    expect(follows).toHaveLength(1);

    // It is on the server, not only on the page.
    await button(page, 'Back').click();
    await page.getByRole('link', { name: /Cottonwood Wash/ }).click();
    await expect(page.getByText('You follow this place.')).toBeVisible();
    await button(page, 'Stop following').click();
    await expect(page.getByText('You no longer follow this place.')).toBeVisible();
    await button(page, 'Back').click();
    await expect(page).toHaveURL(/\/map$/);
  } finally {
    const admin = serviceClient();
    const { data } = await admin.from('listeners').select('id').eq('handle', handle).maybeSingle();
    if (data) await admin.auth.admin.deleteUser(data.id);
  }
});
