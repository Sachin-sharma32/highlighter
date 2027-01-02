import { expect, test } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "bunny-e2e@marginalia.dev";

test.describe("Margin Bunny (Keep in Mind)", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
    await page.getByTestId("library-tasks").click();
    await expect(page.getByTestId("tasks-view")).toBeVisible();
    await page.getByTestId("tasks-tab-keep-in-mind").click();
    await expect(page.getByTestId("keep-in-mind-panel")).toBeVisible();
  });

  test("adds, edits, pauses, and persists Margin Bunny reminders and cadence across reload", async ({
    page,
  }) => {
    const input = page.getByTestId("bunny-reminder-input");
    await input.fill("Drink a glass of water");
    await input.press("Enter");

    const row = page
      .locator("[data-testid^='bunny-reminder-row-']")
      .filter({ hasText: "Drink a glass of water" });
    await expect(row).toBeVisible();

    // Edit inline
    await row
      .getByRole("button", { name: 'Edit "Drink a glass of water"' })
      .click();
    const editInput = page
      .getByTestId("bunny-reminders-list")
      .locator("input")
      .first();
    await editInput.fill("Hydrate and roll shoulders");
    await page.getByRole("button", { name: "Save" }).click();

    await expect(
      page
        .locator("[data-testid^='bunny-reminder-row-']")
        .filter({ hasText: "Hydrate and roll shoulders" }),
    ).toBeVisible();

    // Switch cadence to Playful
    await page.getByTestId("bunny-cadence-playful").click();
    await expect(page.getByTestId("bunny-cadence-playful")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // Reload and verify persistence
    await page.reload();
    await expect(page.getByTestId("keep-in-mind-panel")).toBeVisible();
    await expect(
      page
        .locator("[data-testid^='bunny-reminder-row-']")
        .filter({ hasText: "Hydrate and roll shoulders" }),
    ).toBeVisible();
    await expect(page.getByTestId("bunny-cadence-playful")).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  test("peeks from the margin, cycles reminders, boops away, and snoozes/wakes cleanly", async ({
    page,
  }) => {
    const input = page.getByTestId("bunny-reminder-input");
    await input.fill("Unclench your jaw");
    await input.press("Enter");
    await expect(
      page
        .locator("[data-testid^='bunny-reminder-row-']")
        .filter({ hasText: "Unclench your jaw" }),
    ).toBeVisible();

    await input.fill("Ship the smallest working version");
    await input.press("Enter");
    await expect(
      page
        .locator("[data-testid^='bunny-reminder-row-']")
        .filter({ hasText: "Ship the smallest working version" }),
    ).toBeVisible();

    // Trigger Peek now
    await page.getByTestId("bunny-peek-now-button").click();

    const bunny = page.getByTestId("margin-bunny");
    await expect(bunny).toBeVisible();
    await expect(bunny).toHaveAttribute("data-stage", "peeking", {
      timeout: 5_000,
    });

    const firstText = await page.getByTestId("margin-bunny-text").textContent();
    expect([
      "Unclench your jaw",
      "Ship the smallest working version",
    ]).toContain(firstText?.trim());

    // Cycle to the other reminder
    await page.getByTestId("margin-bunny-next").click();
    await expect(page.getByTestId("margin-bunny-text")).not.toHaveText(
      firstText ?? "",
    );

    // Acknowledge with "Got it" -> happy boop then retreats cleanly
    await page.getByTestId("margin-bunny-got-it").click();
    await expect(bunny).toHaveCount(0, { timeout: 5_000 });

    // Summon via Command Palette (⌘K) and snooze for today
    await page.getByTestId("topnav-search-button").click();
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.getByTestId("command-palette-input").fill("Summon Margin Bunny");
    await page.getByText("Summon Margin Bunny").click();

    await expect(bunny).toHaveAttribute("data-stage", "peeking", {
      timeout: 5_000,
    });
    await page.getByTestId("margin-bunny-snooze").click();
    await expect(bunny).toHaveCount(0, { timeout: 5_000 });

    // Snoozed banner should appear and survive reload
    await expect(page.getByTestId("bunny-snoozed-banner")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("bunny-snoozed-banner")).toBeVisible();

    // Wake up clears snooze
    await page.getByTestId("bunny-wake-button").click();
    await expect(page.getByTestId("bunny-snoozed-banner")).toHaveCount(0);
  });
});
