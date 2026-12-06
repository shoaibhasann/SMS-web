import { getNavigationModules } from "@/lib/modules";
import { expect, test } from "../fixtures";

// Library and Transport need a verified authenticator (MFA) for office staff; the demo admin has none.
const needsAuthenticator = new Set(["library", "transport"]);

test.describe("School Admin navigation", () => {
  for (const item of getNavigationModules("admin")) {
    test(`${item.label} opens without errors`, async ({ page }) => {
      await page.goto(`/modules/${item.key}`);
      await expect(page.locator("#workspace-main h1").first()).toBeVisible();
      await expect(page.getByText(/^Page not found$|Application error/i)).toHaveCount(0);
      if (!needsAuthenticator.has(item.key)) {
        await expect(page.getByText(/could not be loaded/i)).toHaveCount(0);
      }
    });
  }

  test("sidebar groups collapse and remember their state", async ({ page }) => {
    await page.goto("/dashboard");
    const finance = page.getByRole("button", { name: /^Finance/ }).first();
    await expect(finance).toHaveAttribute("aria-expanded", "true");
    await finance.click();
    await expect(finance).toHaveAttribute("aria-expanded", "false");
    await page.reload();
    await expect(page.getByRole("button", { name: /^Finance/ }).first()).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: /^Finance/ }).first().click();
  });

  test("page search finds a module", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Find a page" }).click();
    const search = page.getByRole("dialog", { name: "Find a page" });
    await expect(search).toBeVisible();
    await page.keyboard.type("Fees");
    await search.getByRole("link", { name: /^Fees/ }).first().click();
    await expect(page).toHaveURL(/\/modules\/fees/);
  });
});
