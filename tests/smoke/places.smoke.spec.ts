// The Places tab in the real web build, against the local stack, as a new person: signing in
// from it, following from the map, and stopping from the row.
import { expect, type Page, test } from '@playwright/test';

import { readOtpFromMailpit, serviceClient } from '../contract/stack';

const WASH = '20000000-0000-4000-8000-000000000001';
const NONE = 'You do not follow a place yet.';

let email: string;
test.beforeEach(() => {
  email = `new-${Date.now()}@example.invalid`;
});
// By address, so that it is found however far the test got. Its handle and follows go with it.
test.afterEach(async () => {
  const { auth } = serviceClient();
  for (let page = 1; ; page++) {
    const { data, error } = await auth.admin.listUsers({ page, perPage: 100 });
    if (error) throw error;
    for (const user of data.users.filter((one) => one.email === email)) {
      const deleted = await auth.admin.deleteUser(user.id);
      if (deleted.error) throw deleted.error;
    }
    if (data.users.length < 100) return;
  }
});

// The screens behind the one in front stay in the page, inert, with the same names in them.
const front = (page: Page) => page.locator(':not([inert] *)');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).and(front(page));
const place = (page: Page) => page.getByRole('link', { name: /^Cottonwood Wash/ }).and(front(page));
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).or(page.getByRole('link', { name, exact: true })).first();

test('follow from the map, then see it in Places', async ({ page }) => {
  await page.goto('/');
  await tab(page, 'Places').click();
  await expect(page.getByRole('heading', { name: 'Places', exact: true }).and(front(page))).toBeVisible();
  await expect(page.getByText('Follow a place and it will be here.')).toBeVisible();

  await button(page, 'Sign in').click();
  await page.getByLabel('Email').fill(email);
  await button(page, 'Send code').click();
  await page.getByLabel('Code').fill(await readOtpFromMailpit(email));
  await button(page, 'Sign in').click();
  await expect(page).toHaveURL(/\/places$/);
  await expect(page.getByText(NONE)).toBeVisible();

  await button(page, 'Open the map').click();
  await expect(page).toHaveURL(/\/map$/);
  await place(page).click();
  await button(page, 'Follow this place').click();
  await page.getByRole('textbox', { name: 'Handle' }).fill('nb' + Date.now().toString(36));
  await button(page, 'Claim handle and follow').click();
  await expect(page.getByText('You follow this place.')).toBeVisible();
  await button(page, 'Back').click();

  await tab(page, 'Places').click();
  await expect(page.getByText('You follow 1 place.')).toBeVisible();
  await expect(page.getByRole('link', { name: /^Cottonwood Wash.*Place · Riparian · 2200 ft$/ }).and(front(page))).toBeVisible();
  await place(page).click();
  await expect(page).toHaveURL(new RegExp(`/place/${WASH}$`));
  await button(page, 'Stop following').click();
  await expect(page.getByText('You no longer follow this place.')).toBeVisible();
  await button(page, 'Back').click();
  await expect(page).toHaveURL(/\/places$/);
  await expect(page.getByText(NONE)).toBeVisible();
  await expect(place(page)).toHaveCount(0);
});
