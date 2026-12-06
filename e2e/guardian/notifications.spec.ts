import { expect, openModule, test } from "../fixtures";

test.describe("Guardian notifications", () => {
  test("lists notifications and switches the inbox filter", async ({ page }) => {
    await openModule(page, "notifications");
    await expect(page.getByRole("heading", { level: 1, name: "Notifications", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Inbox", exact: true })).toHaveAttribute("aria-selected", "true");
    const inbox = page.getByRole("tabpanel", { name: "Inbox", exact: true });
    await expect(inbox.getByRole("link", { name: "Fee payment recorded Aarav Sharma", exact: true })).toBeVisible();

    const filters = inbox.getByRole("group", { name: "Filter notifications", exact: true });
    const all = filters.getByRole("button", { name: "All", exact: true });
    const unread = filters.getByRole("button", { name: "Unread", exact: true });
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await unread.click();
    await expect(unread).toHaveAttribute("aria-pressed", "true");
    await expect(all).toHaveAttribute("aria-pressed", "false");
  });
});
