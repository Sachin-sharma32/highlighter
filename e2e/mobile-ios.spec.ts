import { expect, test } from "@playwright/test";
import { resetDb, seedHighlight, signInAs } from "./helpers";

const TEST_EMAIL = "mobile-ios-e2e@marginalia.dev";

test.describe("Mobile iOS PWA experience (390×844 iPhone)", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
  });

  test("renders 5-tab iOS shell with no desktop chrome and zero horizontal overflow", async ({
    page,
  }) => {
    await expect(page.getByTestId("mobile-tab-bar")).toBeVisible();
    await expect(page.getByTestId("topnav")).toHaveCount(0);
    await expect(page.getByTestId("sidebar")).toHaveCount(0);

    const tabs = [
      "mobile-tab-notes",
      "mobile-tab-library",
      "mobile-tab-books",
      "mobile-tab-tasks",
      "mobile-tab-review",
    ];
    for (const tabId of tabs) {
      await page.getByTestId(tabId).click();
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);
    }
  });

  test("pushes Note Editor, hides tab bar, shows bottom formatting bar, and pops back", async ({
    page,
  }) => {
    await page.getByTestId("mobile-tab-notes").click();
    await page.getByTestId("new-note-button").click();
    await page.getByTestId("new-note-option").click();

    await expect(page.getByTestId("note-detail")).toBeVisible();
    await expect(page.getByTestId("mobile-editor-toolbar")).toBeVisible();

    // Tab bar slides away inside deep editor view.
    await expect(page.getByTestId("mobile-tab-bar")).toHaveClass(
      /translate-y-full/,
    );

    const titleInput = page.getByTestId("note-title-input");
    await titleInput.fill("iPhone Field Note");

    await page.getByTestId("mobile-note-back").click();
    await expect(page.getByTestId("notes-list")).toBeVisible();
    await expect(page.getByTestId("mobile-tab-bar")).not.toHaveClass(
      /translate-y-full/,
    );
  });

  test("navigates Library Hub → Inbox → Highlight Detail cleanly", async ({
    page,
  }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/ios-craft",
      title: "Human Interface Craft",
      text: "Great interfaces feel inevitable in the hand.",
    });

    await page.getByTestId("mobile-tab-library").click();
    await expect(page.getByTestId("mobile-library-hub")).toBeVisible();

    await page.getByTestId("mobile-library-inbox").click();
    await expect(page.getByTestId("highlight-list")).toBeVisible();
    await page.getByTestId("highlight-row").first().click();

    await expect(page.getByTestId("highlight-detail")).toBeVisible();
    await expect(page.getByTestId("highlight-detail-quote")).toContainText(
      "Great interfaces feel inevitable",
    );
    await expect(page.getByTestId("mobile-tab-bar")).toHaveClass(
      /translate-y-full/,
    );
  });

  test("switches Tasks / Focus / Reminders segments and opens >= 16px quick-add sheet", async ({
    page,
  }) => {
    await page.getByTestId("mobile-tab-tasks").click();
    await expect(page.getByTestId("tasks-view")).toBeVisible();

    // Switch to Focus (Pomodoro)
    await page.getByTestId("tasks-tab-focus").click();
    await expect(page.getByTestId("mobile-focus-panel")).toBeVisible();
    await expect(page.getByTestId("mobile-pomodoro-clock")).toBeVisible();

    // Switch to Reminders (Keep in Mind)
    await page.getByTestId("tasks-tab-keep-in-mind").click();
    await expect(page.getByTestId("keep-in-mind-panel")).toBeVisible();

    // Back to Tasks and test quick-add input anti-zoom font size (>= 16px)
    await page.getByTestId("tasks-tab-todos").click();
    await page.getByTestId("mobile-task-fab").click();
    const input = page.getByTestId("task-add-input");
    await expect(input).toBeVisible();
    const fontSize = await input.evaluate((el) =>
      parseFloat(window.getComputedStyle(el).fontSize),
    );
    expect(fontSize).toBeGreaterThanOrEqual(16);
  });

  test("opens iOS Settings sheet with hierarchical drill-down and Search sheet", async ({
    page,
  }) => {
    await page.getByTestId("mobile-profile-button").click();
    await expect(page.getByTestId("settings-dialog")).toBeVisible();
    await page
      .getByTestId("settings-dialog")
      .getByRole("button", { name: /Appearance/i })
      .click();
    await expect(page.getByTestId("theme-segmented-control")).toBeVisible();
    await page
      .getByTestId("settings-dialog")
      .getByRole("button", { name: "Done" })
      .click();
    await expect(page.getByTestId("settings-dialog")).toHaveCount(0);

    await page.getByTestId("mobile-search-pill").click();
    await expect(page.getByTestId("command-palette")).toBeVisible();
    const searchInput = page.getByTestId("command-palette-input");
    const fontSize = await searchInput.evaluate((el) =>
      parseFloat(window.getComputedStyle(el).fontSize),
    );
    expect(fontSize).toBeGreaterThanOrEqual(16);
  });
});

test.describe("Mobile Sign-In layout (375×667 iPhone SE)", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("renders Sign-In with zero horizontal overflow on compact iPhone SE", async ({
    page,
  }) => {
    await page.goto("/signin");
    await expect(page.getByText("Welcome back")).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });
});
