import type { Page } from '@playwright/test';

/** Anything on the screen in front, to narrow another locator with `and`. */
export const front = (page: Page) => page.locator(':not([inert] *)');

/** `text` on the screen in front. The tabs behind it stay in the page, inert, and can hold the same names. */
export const inFront = (page: Page, text: string) => page.getByText(text).and(front(page));
