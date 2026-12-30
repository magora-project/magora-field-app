import type { Page } from '@playwright/test';

/** `text` on the screen in front. The tabs behind it stay in the page, inert, and can hold the same names. */
export const inFront = (page: Page, text: string) => page.getByText(text).and(page.locator(':not([inert] *)'));
