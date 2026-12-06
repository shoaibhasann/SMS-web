import { expect, test as base, type Page } from "@playwright/test";

// Fails a test when the page throws an uncaught error, so a broken screen cannot pass silently.
export const test = base.extend<{ pageErrors: Error[] }>({
  pageErrors: [async ({ page }, use) => {
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await use(errors);
    expect(errors.map((error) => error.message), "uncaught page errors").toEqual([]);
  }, { auto: true }],
});
export { expect };

export async function openModule(page: Page, key: string) {
  await page.goto(`/modules/${key}`);
  await expect(page.locator("#workspace-main h1").first()).toBeVisible();
}
