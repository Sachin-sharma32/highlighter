import { expect, test } from "@playwright/test";
import { resetDb, seedHighlight, signInAs } from "./helpers";

const TEST_EMAIL = "archive-e2e@marginalia.dev";

test.describe("Archive lifecycle (soft-delete, restore, purge & retention)", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
  });

  test("soft-deletes a task, note, and collection, then filters, restores, and permanently deletes", async ({
    page,
  }) => {
    // 1. Create and delete a collection
    await page.getByTestId("new-collection-button").click();
    await page.getByTestId("new-collection-input").fill("Archived Folder");
    await page.getByTestId("create-collection-submit").click();
    const colRow = page
      .locator("[data-testid^='collection-item-']")
      .filter({ hasText: "Archived Folder" })
      .first();
    await expect(colRow).toBeVisible();
    await colRow
      .getByRole("button", { name: "Actions for Archived Folder" })
      .click();
    await page.getByRole("menuitem", { name: "Delete collection" }).click();
    await page.getByRole("button", { name: "Move to Archive" }).click();
    await expect(colRow).toHaveCount(0);

    // 2. Create and delete a task
    await page.getByTestId("library-tasks").click();
    await page.getByTestId("task-add-input").fill("Recoverable Task");
    await page.getByTestId("task-add-input").press("Enter");
    const taskRow = page
      .locator("[data-testid^='task-row-']")
      .filter({ hasText: "Recoverable Task" });
    await expect(taskRow).toBeVisible();
    await taskRow
      .getByRole("button", { name: 'Delete "Recoverable Task"' })
      .click();
    await expect(taskRow).toHaveCount(0);

    // 3. Seed and delete a highlight
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/archive-test",
      title: "Archive Source",
      text: "This quote will be permanently purged.",
    });
    await page.getByTestId("library-all-highlights").click();
    await page.getByTestId("highlight-row").first().click();
    await page.getByRole("button", { name: "Delete highlight" }).click();
    await page.getByRole("button", { name: "Move to Archive" }).click();
    await expect(page.getByTestId("highlight-row")).toHaveCount(0);

    // 4. Open Archive and verify all 3 items are listed
    await page.getByTestId("library-archive").click();
    const archiveView = page.getByTestId("archive-view");
    await expect(archiveView).toContainText("Archived Folder");
    await expect(archiveView).toContainText("Recoverable Task");
    await expect(archiveView).toContainText(
      "This quote will be permanently purged.",
    );

    // 5. Search filter inside Archive
    await page.getByTestId("archive-search-input").fill("Recoverable");
    await expect(archiveView).toContainText("Recoverable Task");
    await expect(archiveView).not.toContainText("Archived Folder");
    await page.getByTestId("archive-search-input").fill("");

    // 6. Restore the task and verify it returns to /tasks
    const archivedTaskCard = page
      .locator("[data-testid^='archive-item-todos-']")
      .first();
    await archivedTaskCard.locator("[data-testid^='archive-restore-']").click();
    await expect(archivedTaskCard).toHaveCount(0);

    await page.getByTestId("library-tasks").click();
    await expect(
      page
        .locator("[data-testid^='task-row-']")
        .filter({ hasText: "Recoverable Task" }),
    ).toBeVisible();

    // 7. Return to Archive and permanently delete the highlight
    await page.getByTestId("library-archive").click();
    const archivedHighlightCard = page
      .locator("[data-testid^='archive-item-highlights-']")
      .first();
    await archivedHighlightCard
      .locator("[data-testid^='archive-delete-forever-']")
      .click();
    await page.getByRole("button", { name: "Delete forever" }).click();
    await expect(archivedHighlightCard).toHaveCount(0);

    // 8. Empty remaining archive
    await page.getByTestId("empty-archive-button").click();
    await page
      .getByRole("alertdialog")
      .or(page.getByRole("dialog"))
      .getByRole("button", { name: "Empty archive" })
      .click();
    await expect(archiveView).toContainText("Your archive is empty");
  });

  test("switches auto-delete retention between 30d and 60d and persists", async ({
    page,
  }) => {
    await page.getByTestId("library-archive").click();
    await expect(page.getByTestId("archive-view")).toContainText("30 days");

    await page.getByTestId("archive-retention-60").click();
    await expect(page.getByTestId("archive-view")).toContainText("60 days");

    await page.reload();
    await expect(page.getByTestId("archive-view")).toContainText("60 days");

    await page.getByTestId("archive-retention-30").click();
    await expect(page.getByTestId("archive-view")).toContainText("30 days");
  });
});
