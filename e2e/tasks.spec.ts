import { expect, test } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "tasks-e2e@marginalia.dev";

test.describe("Tasks workspace", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
    await page.getByTestId("library-tasks").click();
    await expect(page.getByTestId("tasks-view")).toBeVisible();
  });

  test("adds a task, edits it inline, and persists across reload", async ({
    page,
  }) => {
    const input = page.getByTestId("task-add-input");
    await input.fill("Read Chapter 4");
    await input.press("Enter");

    const row = page
      .locator("[data-testid^='task-row-']")
      .filter({ hasText: "Read Chapter 4" });
    await expect(row).toBeVisible();

    // Edit inline
    await row.getByRole("button", { name: 'Edit "Read Chapter 4"' }).click();
    const editInput = page
      .getByTestId("tasks-view")
      .locator("li input")
      .first();
    await editInput.fill("Read Chapters 4 and 5");
    await page.getByRole("button", { name: "Save" }).click();

    await expect(
      page
        .locator("[data-testid^='task-row-']")
        .filter({ hasText: "Read Chapters 4 and 5" }),
    ).toBeVisible();

    await page.reload();
    await expect(
      page
        .locator("[data-testid^='task-row-']")
        .filter({ hasText: "Read Chapters 4 and 5" }),
    ).toBeVisible();
  });

  test("creates a scheduled task with preset due date and completes it", async ({
    page,
  }) => {
    await page.getByTestId("task-add-input").fill("Ship E2E test suite");
    await page.getByRole("button", { name: "Tomorrow" }).click();
    await page.getByRole("button", { name: "Add", exact: true }).click();

    const row = page
      .locator("[data-testid^='task-row-']")
      .filter({ hasText: "Ship E2E test suite" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Tomorrow");

    // Complete task
    await row
      .getByRole("button", { name: 'Complete "Ship E2E test suite"' })
      .click();

    // Completed section toggle should appear and show the completed task
    const completedToggle = page.getByRole("button", {
      name: /^Completed \(\d+\)$/i,
    });
    await expect(completedToggle).toBeVisible();
    await completedToggle.click();

    await expect(
      page
        .locator("[data-testid^='task-row-']")
        .filter({ hasText: "Ship E2E test suite" }),
    ).toBeVisible();
  });

  test("moves a deleted task to Archive", async ({ page }) => {
    const input = page.getByTestId("task-add-input");
    await input.fill("Task to archive");
    await input.press("Enter");

    const row = page
      .locator("[data-testid^='task-row-']")
      .filter({ hasText: "Task to archive" });
    await expect(row).toBeVisible();

    await row.getByRole("button", { name: 'Delete "Task to archive"' }).click();
    await expect(row).toHaveCount(0);

    await page.getByTestId("library-archive").click();
    await expect(page.getByTestId("archive-view")).toContainText(
      "Task to archive",
    );
  });
});
