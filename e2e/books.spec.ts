import { expect, test } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "books-e2e@marginalia.dev";

test.describe("Books library & Book Reader", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
    await page.getByTestId("library-books").click();
    await expect(page.getByTestId("books-view")).toBeVisible();
  });

  test("uploads a multi-chapter markdown book, reads chapters, archives, and restores it", async ({
    page,
  }) => {
    const ch1Text =
      "Marginalia transforms static text into an active dialogue between reader and author. ".repeat(
        10,
      );
    const ch2Text =
      "The second chapter explores durable personal knowledge systems and spaced repetition.";
    const bookMarkdown = `# Chapter One: Reading\n\n${ch1Text}\n\n# Chapter Two: Memory\n\n${ch2Text}`;

    // Upload book via the hidden file input on BooksView
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: "The_Art_of_Reading.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(bookMarkdown, "utf8"),
    });

    // Navigates straight into the Book Reader for the newly uploaded book
    await page.waitForURL((url) => url.pathname.startsWith("/books/"), {
      timeout: 20_000,
    });
    await expect(
      page.getByText("Marginalia transforms static text").first(),
    ).toBeVisible({ timeout: 10_000 });

    // Return to /books (BookReader is a fullscreen overlay) and verify the book card is persisted
    await page.goto("/books");
    await expect(page.getByTestId("books-view")).toBeVisible();
    const bookCard = page
      .getByTestId("book-card")
      .filter({ hasText: "The Art of Reading" });
    await expect(bookCard).toBeVisible();
    await expect(bookCard).toContainText("Ch 1 / 2");

    // Soft-delete the book to Archive
    await bookCard
      .getByRole("button", { name: /Delete/i })
      .click({ force: true });
    await page.getByRole("button", { name: "Move to Archive" }).click();
    await expect(bookCard).toHaveCount(0);

    // Verify it appears in Archive and restore it back to Books
    await page.getByTestId("library-archive").click();
    const archivedBook = page
      .locator("[data-testid^='archive-item-books-']")
      .filter({ hasText: "The Art of Reading" });
    await expect(archivedBook).toBeVisible();
    await archivedBook.locator("[data-testid^='archive-restore-']").click();
    await expect(archivedBook).toHaveCount(0);

    await page.getByTestId("library-books").click();
    await expect(bookCard).toBeVisible();
  });
});
