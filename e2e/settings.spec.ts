import { expect, test } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "settings-e2e@marginalia.dev";

test.describe("Settings & MCP token management", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
  });

  test("navigates between settings tabs and persists dark theme across reload", async ({
    page,
  }) => {
    await page.goto("/settings/appearance");
    const dialog = page.getByTestId("settings-dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Appearance" }),
    ).toBeVisible();

    // Select dark theme
    await dialog.getByTestId("theme-option-dark").click();
    await expect(dialog.getByTestId("theme-option-dark")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Verify theme persists after reload
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(dialog.getByTestId("theme-option-dark")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // Switch through key tabs cleanly
    await dialog.getByRole("button", { name: "Highlight colors" }).click();
    await expect(dialog).toContainText("Highlight colors");

    await dialog.getByRole("button", { name: "Shortcuts" }).click();
    await expect(dialog).toContainText("Shortcuts");

    await dialog.getByRole("button", { name: "Account" }).click();
    await expect(dialog).toContainText(TEST_EMAIL);
  });

  test("follows OS/system color scheme automatically and updates live without reload", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/settings/appearance");
    const dialog = page.getByTestId("settings-dialog");
    await expect(dialog).toBeVisible();

    // Select System theme
    await dialog.getByTestId("theme-option-system").click();
    await expect(dialog.getByTestId("theme-option-system")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme-preference",
      "system",
    );

    // OS switches to dark -> dashboard updates immediately without reload
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(dialog).toContainText("currently Dark");

    // Persists system preference on reload while OS is dark
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(dialog.getByTestId("theme-option-system")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // OS switches back to light -> dashboard follows live
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(dialog).toContainText("currently Light");

    // Explicit Light override stays light even if OS switches to dark
    await dialog.getByTestId("theme-option-light").click();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("creates and revokes a personal MCP token in AI & MCP settings", async ({
    page,
  }) => {
    await page.goto("/settings/ai");
    const dialog = page.getByTestId("settings-dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "AI & MCP" }),
    ).toBeVisible();

    // Create a new personal MCP token
    const labelInput = dialog.getByPlaceholder(
      "Label (e.g. Antigravity, ChatGPT, Claude)",
    );
    await labelInput.fill("E2E Test Client");
    await dialog.getByRole("button", { name: "New token" }).click();

    await expect(
      dialog.getByText("Copy your new token now — it won’t be shown again."),
    ).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByText("E2E Test Client")).toBeVisible();

    // Revoke the newly created token
    await dialog
      .getByRole("button", { name: /Revoke/i })
      .first()
      .click();
    await expect(dialog.getByText("E2E Test Client")).toHaveCount(0);
  });
});
