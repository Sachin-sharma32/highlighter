import { expect, test } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "notes-e2e@marginalia.dev";

test.describe("Notes & Whiteboards", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
  });

  test("creates a rich-text note, edits title and body, and persists across reload", async ({
    page,
  }) => {
    await page.getByTestId("library-custom-notes").click();
    await expect(page.getByTestId("notes-list")).toBeVisible();

    await page.getByTestId("new-note-button").click();
    await page.getByTestId("new-note-option").click();
    await expect(page.getByRole("menu")).toHaveCount(0);

    const titleInput = page.getByTestId("note-title-input");
    await expect(titleInput).toBeVisible();
    await titleInput.fill("Architecture Decisions");

    // Type inside the Lexical rich-text editor body
    const editor = page.locator(".ContentEditable__root").first();
    await expect(editor).toBeVisible();
    await editor.click({ position: { x: 40, y: 30 } });
    await expect(editor).toBeFocused();
    await editor.pressSequentially(
      "Note bodies live in the dedicated noteBodies table.",
    );

    // Wait for both title and body mutations to commit to Convex (reflected live in NotesList preview)
    const noteRow = page
      .getByTestId("note-row")
      .filter({ hasText: "Architecture Decisions" });
    await expect(noteRow).toContainText(
      "Note bodies live in the dedicated noteBodies table.",
      { timeout: 10_000 },
    );

    // Reload and verify both title and body persisted from noteBodies
    await page.reload();
    await expect(page.getByTestId("note-title-input")).toHaveValue(
      "Architecture Decisions",
    );
    await expect(page.locator(".ContentEditable__root").first()).toContainText(
      "Note bodies live in the dedicated noteBodies table.",
    );
  });

  test("assigns a note to a collection and filters by that collection", async ({
    page,
  }) => {
    // Create a collection first
    await page.getByTestId("new-collection-button").click();
    await page.getByTestId("new-collection-input").fill("Research");
    await page.getByTestId("create-collection-submit").click();
    const collectionItem = page
      .locator("[data-testid^='collection-item-']")
      .filter({ hasText: "Research" })
      .first();
    await expect(collectionItem).toBeVisible();

    // Create a note and assign it to Research
    await page.getByTestId("new-note-button").click();
    await page.getByTestId("new-note-option").click();
    await page.getByTestId("note-title-input").fill("Paper Summary");
    await expect(page.getByTestId("note-detail")).toContainText("Saved", {
      timeout: 10_000,
    });

    await page.getByTestId("note-collection-trigger").click();
    await page
      .locator("[data-radix-popper-content-wrapper]")
      .getByRole("button", { name: "Research" })
      .click();
    await expect(page.getByTestId("note-collection-trigger")).toContainText(
      "Research",
    );

    // Click the Research collection in the sidebar and confirm the note appears
    await collectionItem.locator("button").first().click();
    await expect(page.getByText("Paper Summary").first()).toBeVisible();
  });

  test("creates a whiteboard and renders Excalidraw canvas cleanly", async ({
    page,
  }) => {
    await page.getByTestId("new-note-button").click();
    await page.getByTestId("new-whiteboard-option").click();

    const titleInput = page.getByTestId("whiteboard-title-input");
    await expect(titleInput).toBeVisible();
    await titleInput.fill("System Diagram");

    await expect(
      page.getByTestId("note-row").filter({ hasText: "System Diagram" }),
    ).toBeVisible({ timeout: 10_000 });

    // Excalidraw mounts its wrapper/canvas inside the detail pane
    await expect(
      page.locator(".excalidraw, canvas.excalidraw__canvas").first(),
    ).toBeVisible({ timeout: 15_000 });
  });

  test("deletes a note to Archive via confirmation dialog", async ({
    page,
  }) => {
    await page.getByTestId("new-note-button").click();
    await page.getByTestId("new-note-option").click();
    await page.getByTestId("note-title-input").fill("Temporary Scratchpad");
    await expect(page.getByTestId("note-detail")).toContainText("Saved", {
      timeout: 10_000,
    });

    await page
      .getByTestId("note-detail")
      .getByRole("button", { name: "Delete note" })
      .click();
    await page.getByRole("button", { name: "Move to Archive" }).click();

    await expect(
      page.getByTestId("note-row").filter({ hasText: "Temporary Scratchpad" }),
    ).toHaveCount(0);

    await page.getByTestId("library-archive").click();
    await expect(page.getByTestId("archive-view")).toContainText(
      "Temporary Scratchpad",
    );
  });

  test("sorts notes alphabetically and bulk-deletes selected notes to Archive", async ({
    page,
  }) => {
    for (const title of ["Zebra Notes", "Alpha Notes"]) {
      const prevUrl = page.url();
      await page.getByTestId("new-note-button").click();
      await page.getByTestId("new-note-option").click();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect
        .poll(() => page.url(), { timeout: 10_000 })
        .not.toBe(prevUrl);
      await expect(page.getByTestId("note-title-input")).toHaveValue(
        "Untitled note",
      );
      await page.getByTestId("note-title-input").fill(title);
      await expect(
        page.getByTestId("note-row").filter({ hasText: title }),
      ).toBeVisible({ timeout: 10_000 });
    }

    // Sort alphabetically A-Z -> Alpha Notes comes first
    await page.getByTestId("notes-sort-button").click();
    await page.getByTestId("notes-sort-alpha").click();
    await expect(page.getByTestId("note-row").first()).toContainText(
      "Alpha Notes",
    );

    // Toggle sort direction to Z-A -> Zebra Notes comes first
    await page.getByTestId("notes-sort-dir-toggle").click();
    await expect(page.getByTestId("note-row").first()).toContainText(
      "Zebra Notes",
    );

    // Multi-select all and bulk-delete to Archive
    await page.getByTestId("notes-select-mode").click();
    await page.getByTestId("notes-select-all").click();
    await page.getByTestId("notes-bulk-delete").click();
    await page.getByRole("button", { name: "Move to Archive" }).click();

    await expect(page.getByTestId("note-row")).toHaveCount(0);

    await page.getByTestId("library-archive").click();
    await expect(page.getByTestId("archive-view")).toContainText("Alpha Notes");
    await expect(page.getByTestId("archive-view")).toContainText("Zebra Notes");
  });
});
