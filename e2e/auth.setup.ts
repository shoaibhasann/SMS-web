import { expect, test as setup } from "@playwright/test";
import { roleEmailVariable, roleProjects } from "./roles";

for (const { role, dashboardHeading } of roleProjects) {
  const emailVariable = roleEmailVariable(role);
  const passwordVariable = role === "admin" ? "E2E_ADMIN_PASSWORD" : "E2E_ROLE_PASSWORD";
  const email = process.env[emailVariable];
  const password = process.env[passwordVariable];

  setup.describe(() => {
    setup.skip(!email, `${emailVariable} is missing. Set it in .env.e2e.local to run ${role} tests.`);

    setup(`sign in as ${role}`, async ({ page }) => {
      if (!password) throw new Error(`Set ${passwordVariable} in .env.e2e.local (see e2e/README.md).`);
      await page.goto("/login");
      await page.getByRole("textbox", { name: "Email address", exact: true }).fill(email!);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard/);
      await expect(page.locator("#workspace-main").getByRole("heading", { name: dashboardHeading, exact: true })).toBeVisible();
      await page.context().storageState({ path: `e2e/.auth/${role}.json` });
    });
  });
}
