import { expect, test } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "flashcards-e2e@marginalia.dev";

test.describe("Flashcards & FSRS-6 spaced repetition", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
    await page.getByTestId("library-review").click();
    await expect(page.getByTestId("review-view")).toBeVisible();
  });

  test("creates a deck, adds a card, completes a review session, and deletes the deck to Archive", async ({
    page,
  }) => {
    // Ensure Anki Decks tab is active
    await page.getByRole("button", { name: "Anki Decks" }).click();

    // 1. Create a new deck
    await page.getByRole("button", { name: "New deck" }).click();
    const deckInput = page.getByPlaceholder("e.g. Japanese::Core 2k");
    await expect(deckInput).toBeVisible();
    await deckInput.fill("German::Basics");
    await page.getByRole("button", { name: "Create", exact: true }).click();

    await expect(page.getByText("Basics")).toBeVisible();

    // 2. Add a Basic flashcard to the deck
    await page.getByRole("button", { name: "Add card" }).first().click();
    await page.locator("#card-front").fill("der Apfel");
    await page.locator("#card-back").fill("the apple");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Add card" })
      .click();

    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 3. Click the deck to start a study session
    await page.getByRole("button", { name: /Basics/ }).click();
    await expect(
      page.getByRole("button", { name: /Show answer/i }),
    ).toBeVisible({ timeout: 10_000 });

    // 4. Reveal answer and grade "Easy" so the single card finishes the session
    await page.getByRole("button", { name: /Show answer/i }).click();
    await page.getByRole("button", { name: /Easy/i }).click();

    await expect(
      page.getByText("Congratulations! You finished for now"),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/1 review logged today/)).toBeVisible();

    // 5. Return to decks and verify review stats persisted after reload
    await page.getByRole("button", { name: "Back to decks" }).click();
    await page.reload();
    await expect(page.getByText("Reviewed today")).toBeVisible();

    // 5b. Open Deck Options and verify Auto-mark Again on timeout defaults to OFF
    await page.getByRole("button", { name: "Deck options" }).first().click();
    const optionsDialog = page.getByRole("dialog");
    await expect(optionsDialog).toBeVisible();
    await expect(optionsDialog.getByRole("switch").first()).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await optionsDialog.getByRole("button", { name: "Cancel" }).click();

    // 5c. Open Card Browser and verify search + card count footer
    await page.getByRole("button", { name: "Browse cards" }).first().click();
    const browserDialog = page.getByRole("dialog");
    await expect(browserDialog).toContainText("der Apfel");
    await expect(browserDialog).toContainText("Showing 1–1 of 1");
    await browserDialog
      .getByPlaceholder("Filter by text or tag…")
      .fill("Apfel");
    await expect(browserDialog).toContainText("der Apfel");
    await page.keyboard.press("Escape");

    // 6. Delete the deck and confirm it moves to Archive
    await page.getByRole("button", { name: "Delete deck" }).first().click();
    await page
      .getByRole("alertdialog")
      .or(page.getByRole("dialog"))
      .getByRole("button", { name: /Delete|Move to Archive/i })
      .click();

    await page.getByTestId("library-archive").click();
    await expect(page.getByTestId("archive-view")).toContainText(
      "German::Basics",
    );
  });
});
