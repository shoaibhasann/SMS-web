import { expect, openModule, test } from "../fixtures";

test.describe("Receipts", () => {
  test("shows invoices with view and print controls and switches to receipts", async ({ page }) => {
    await openModule(page, "invoices");
    const types = page.getByRole("group", { name: "Document type", exact: true });
    await expect(types.getByRole("button", { name: "Invoices", exact: true })).toHaveAttribute("aria-pressed", "true");
    const invoices = page.getByRole("region", { name: "Invoice records", exact: true });
    await expect(invoices.getByRole("button", { name: "View invoice", exact: true }).first()).toBeVisible();
    await expect(invoices.getByRole("button", { name: "Print invoice", exact: true }).first()).toBeVisible();

    const receipts = types.getByRole("button", { name: "Receipts", exact: true });
    await receipts.click();
    await expect(receipts).toHaveAttribute("aria-pressed", "true");
    await expect(invoices).toBeHidden();
  });
});
