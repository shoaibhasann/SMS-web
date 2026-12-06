import type { UiRole } from "@/lib/auth/roles";
import { getNavigationModules, roleLabels } from "@/lib/modules";
import { expect, openModule, test } from "./fixtures";

const needsAuthenticator = new Set(["library", "transport", "inventory", "hr-payroll", "leave", "documents"]);

export function navigationSmoke(role: UiRole) {
  test.describe(`${roleLabels[role]} navigation`, () => {
    for (const item of getNavigationModules(role)) {
      const headingOnly = role === "principal" && needsAuthenticator.has(item.key);

      test(`${item.label} opens${headingOnly ? "" : " without errors"}`, async ({ page }) => {
        await openModule(page, item.key);
        if (!headingOnly) {
          await expect(page).toHaveURL(`/modules/${item.key}`);
          await expect(page.getByText(/^Page not found$|Application error|could not be loaded/i)).toHaveCount(0);
        }
      });
    }
  });
}
