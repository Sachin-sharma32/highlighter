import { expect, test } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "pomodoro-e2e@marginalia.dev";

test.describe("Pomodoro focus timer", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
  });

  test("starts, pauses, persists across reload, switches phase, and resets", async ({
    page,
  }) => {
    const trigger = page.getByTestId("pomodoro-trigger");
    await expect(trigger).toBeVisible();
    await trigger.click();

    const popover = page.getByTestId("pomodoro-popover");
    await expect(popover).toBeVisible();
    await expect(page.getByTestId("pomodoro-clock")).toContainText("25:00");

    // Switch to 15 / 3 preset
    await popover.getByRole("button", { name: "15 / 3" }).click();
    await expect(page.getByTestId("pomodoro-clock")).toContainText("15:00");

    // Start focus timer
    const primaryBtn = page.getByTestId("pomodoro-start-pause");
    await primaryBtn.click();
    await expect(primaryBtn).toContainText("Pause");

    // Pause timer and verify paused state persists across reload
    await primaryBtn.click();
    await expect(primaryBtn).toContainText("Resume");

    await page.reload();
    await page.getByTestId("pomodoro-trigger").click();
    await expect(page.getByTestId("pomodoro-start-pause")).toContainText(
      "Resume",
    );

    // Reset back to Ready
    await page.getByRole("button", { name: "Reset current session" }).click();
    await expect(page.getByTestId("pomodoro-start-pause")).toContainText(
      "Start focus",
    );

    // Switch to Rest phase
    await page.getByRole("button", { name: "Switch to rest" }).click();
    await expect(page.getByTestId("pomodoro-clock")).toContainText("03:00");
  });
});
