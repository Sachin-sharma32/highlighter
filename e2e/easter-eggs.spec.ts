import { expect, test } from "@playwright/test";
import { resetDb, seedHighlight, signInAs } from "./helpers";

const TEST_EMAIL = "easter-eggs-e2e@marginalia.dev";

test.describe("Marginalia editorial Easter eggs", () => {
  test.beforeEach(async () => {
    await resetDb(TEST_EMAIL);
  });

  test("Ex Libris stamp on logo taps and Printer’s Colophon via ⌘K", async ({
    page,
  }) => {
    await signInAs(page, TEST_EMAIL);

    // 1. Rapidly tap the M monogram 5 times -> Ex Libris stamp appears
    const logo = page.getByTestId("topnav-logo");
    for (let i = 0; i < 5; i++) {
      await logo.click();
    }
    const stamp = page.getByTestId("ex-libris-stamp");
    await expect(stamp).toBeVisible();
    await expect(stamp).toHaveAttribute("data-mark", "manicule");

    // Another tap while ink is wet cycles to the next mark (pilcrow)
    await logo.click();
    await expect(stamp).toHaveAttribute("data-mark", "pilcrow");

    // 2. Hidden Printer's Colophon via ⌘K
    await page.getByTestId("topnav-search-button").click();
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.getByTestId("command-palette-input").fill("colophon");
    await page.getByText("Printer’s Colophon (Ex Libris)").click();

    const colophon = page.getByTestId("colophon-dialog");
    await expect(colophon).toBeVisible();
    await expect(colophon).toContainText("Colophon");
    await expect(colophon).toContainText("Ex libris");
    await expect(colophon).toContainText("highlights");
  });

  test("Silk bookmark ribbon in notes and interactive paper dog-ear on highlights", async ({
    page,
  }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/craft",
      title: "The Craft of Margins",
      text: "Good typography is invisible until you look closely.",
      color: "amber",
    });

    await signInAs(page, TEST_EMAIL);

    // 3. Pull-down silk bookmark ribbon inside an open note
    await page.getByTestId("library-custom-notes").click();
    await page.getByTestId("new-note-button").click();
    await page.getByTestId("new-note-option").click();
    const ribbon = page.getByTestId("bookmark-ribbon");
    await expect(ribbon).toBeVisible();
    await ribbon.click();
    await expect(page.getByTestId("bookmark-ribbon-whisper")).toHaveCSS(
      "opacity",
      "1",
    );

    // 4. Interactive paper dog-ear on a highlight quote card (persists across reload)
    await page.getByTestId("library-all-highlights").click();
    await page
      .getByText("Good typography is invisible until you look closely.")
      .first()
      .click();
    await expect(page.getByTestId("highlight-detail-quote")).toBeVisible();

    const dogEar = page.getByTestId("paper-dog-ear");
    await expect(dogEar).toHaveAttribute("data-folded", "false");
    await dogEar.click();
    await expect(dogEar).toHaveAttribute("data-folded", "true");

    await page.reload();
    await expect(page.getByTestId("paper-dog-ear")).toHaveAttribute(
      "data-folded",
      "true",
    );

    // Unfold
    await page.getByTestId("paper-dog-ear").click();
    await expect(page.getByTestId("paper-dog-ear")).toHaveAttribute(
      "data-folded",
      "false",
    );
  });

  test("Midnight Oil whisper in dark mode after midnight and Ink Flourish on completing last task", async ({
    page,
  }) => {
    // 5. Midnight Oil Mode (1:30 AM + dark mode)
    await page.clock.install({ time: new Date("2027-01-02T01:30:00") });
    await page.addInitScript(() => {
      localStorage.setItem("marginalia.theme", "dark");
    });

    await signInAs(page, TEST_EMAIL);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByTestId("midnight-oil-badge")).toBeVisible();

    // Switching to light mode hides Midnight Oil Mode
    await page.getByTestId("topnav-search-button").click();
    await page.getByTestId("command-palette-input").fill("Theme: Light");
    await page.getByText("Theme: Light").click();
    await expect(page.getByTestId("midnight-oil-badge")).toHaveCount(0);

    // 6. Ink Flourish draws when checking off the last open task
    await page.getByTestId("library-tasks").click();
    await expect(page.getByTestId("tasks-view")).toBeVisible();

    const input = page.getByTestId("task-add-input");
    await input.fill("Finish the final chapter");
    await input.press("Enter");

    const row = page
      .locator("[data-testid^='task-row-']")
      .filter({ hasText: "Finish the final chapter" });
    await expect(row).toBeVisible();

    await row
      .getByRole("button", { name: 'Complete "Finish the final chapter"' })
      .click();
    await expect(page.getByTestId("ink-flourish")).toBeVisible();
  });
});
