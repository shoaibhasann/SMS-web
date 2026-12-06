import { expect, test as base, type Page } from "@playwright/test";
import { roleEmailVariable, roleProjects } from "./roles";

export const test = base.extend<{ pageErrors: Error[] }>({
  storageState: async ({ storageState }, runWithStorageState, testInfo) => {
    const project = roleProjects.find(({ name }) => name === testInfo.project.name);
    if (project) {
      const emailVariable = roleEmailVariable(project.role);
      testInfo.skip(!process.env[emailVariable], `${emailVariable} is missing. Set it in .env.e2e.local to run ${project.name} tests.`);
    }
    await runWithStorageState(storageState);
  },
  // Fails a test when the page throws an uncaught error, so a broken screen cannot pass silently.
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
  await expect(page.locator("#workspace-main").getByRole("heading", { level: 1 }).first()).toBeVisible();
}
