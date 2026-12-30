// The Map tab in the real web build, signed out, against the local stack: a list, because
// the native map does not run in a browser.
import { expect, type Page, test } from '@playwright/test';

import { resetListens } from '../contract/stack';

test.beforeEach(() => resetListens());

/** The test server answers only `/`. */
async function openMap(page: Page) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Map' }).or(page.getByRole('link', { name: 'Map' })).first().click();
}

/** On this screen: the Today tab stays in the page behind it, with some of the same names. */
const shown = (page: Page, text: string) => page.getByText(text).filter({ visible: true });

test('map list on web', async ({ page }) => {
  const reads: string[] = [];
  let located = false;
  await page.exposeFunction('noteLocated', () => (located = true));
  await page.addInitScript(() => {
    const note = () => (window as unknown as { noteLocated: () => void }).noteLocated();
    navigator.geolocation.getCurrentPosition = note;
    navigator.geolocation.watchPosition = () => (note(), 0);
  });
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/rest/v1/')) reads.push(pathname.slice('/rest/v1/'.length));
  });

  await page.goto('/');
  await expect(page.getByText('Canyon Towhee')).toBeVisible();
  await page.getByRole('tab', { name: 'Map' }).or(page.getByRole('link', { name: 'Map' })).first().click();
  await expect(page.getByText('3 places, 6 Listens')).toBeVisible();
  for (const place of ['Cottonwood Wash', 'Mesa Trail post', 'Spruce Gulch post']) await expect(page.getByText(place)).toBeVisible();
  await expect(shown(page, 'Canyon Towhee')).toBeVisible();
  await expect(shown(page, '@fieldtest').first()).toBeVisible();
  expect([...new Set(reads)].sort()).toEqual(['nodes', 'public_listen_sessions', 'public_mobile_detections']);
  expect(located).toBe(false);
});

test('the map list says when it cannot load, and recovers', async ({ page }) => {
  const backend = /\/rest\/v1\//;
  await page.route(backend, (route) => route.abort());
  await openMap(page);
  await expect(page.getByRole('alert')).toContainText('Places and Listens could not be loaded. Check your connection');
  await page.unroute(backend);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('3 places, 6 Listens')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
