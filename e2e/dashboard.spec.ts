import { expect, test } from "@playwright/test";
import { resetDb, seedHighlight, signInAs } from "./helpers";

const TEST_EMAIL = "dashboard-e2e@marginalia.dev";

test.describe("Dashboard, highlights, collections & command palette", () => {
  test.beforeEach(async ({ page }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);
  });

  test("renders the authenticated dashboard and creates a collection", async ({
    page,
  }) => {
    await expect(page.getByTestId("topnav-logo")).toBeVisible();
    await expect(page.getByTestId("new-collection-button")).toBeVisible();
    await expect(page.getByTestId("library-all-highlights")).toBeVisible();

    await page.getByTestId("new-collection-button").click();
    await page.getByTestId("new-collection-input").fill("Field Notes");
    await page.getByTestId("create-collection-submit").click();

    await expect(
      page.locator("[data-testid^='collection-item-']").first(),
    ).toContainText("Field Notes");
  });

  test("loads a seeded highlight and persists note edits", async ({ page }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/article",
      title: "Seeded Article",
      text: "The margins are where the argument happens.",
    });

    await page.getByTestId("library-all-highlights").click();
    await page.getByTestId("highlight-row").first().click();

    const noteField = page.getByTestId("highlight-note-input");
    await noteField.fill("A saved test note.");
    await noteField.press("Tab");

    await page.reload();
    await expect(page.getByTestId("highlight-note-input")).toHaveValue(
      "A saved test note.",
    );

    // Should also appear under Annotated highlights
    await page.getByTestId("library-notes").click();
    await expect(page.getByTestId("highlight-row")).toHaveCount(1);
  });

  test("updates highlight color, manages tags, and filters by tag", async ({
    page,
  }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/design",
      title: "Design Notes",
      text: "Simplicity is about subtracting the obvious.",
      color: "amber",
    });
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/history",
      title: "History Notes",
      text: "Those who cannot remember the past are condemned to repeat it.",
      color: "sky",
    });

    await page.getByTestId("library-all-highlights").click();
    await page
      .getByTestId("highlight-row")
      .filter({ hasText: "Simplicity is about subtracting" })
      .click();

    // Change color to rose
    await page.getByTestId("highlight-color-rose").click();

    // Add a tag via the inline tag input
    await page.getByRole("button", { name: "tag" }).click();
    const tagInput = page.getByPlaceholder("tag name");
    await tagInput.fill("minimalism");
    await tagInput.press("Enter");

    await expect(
      page.getByTestId("sidebar").getByRole("button", { name: /#minimalism/ }),
    ).toBeVisible();

    // Filter by the tag in the sidebar -> only 1 highlight should match
    await page
      .getByTestId("sidebar")
      .getByRole("button", { name: /#minimalism/ })
      .click();
    await expect(page.getByTestId("highlight-row")).toHaveCount(1);
    await expect(page.getByTestId("highlight-row").first()).toContainText(
      "Simplicity is about subtracting",
    );
  });

  test("moves a highlight from Inbox into a collection", async ({ page }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/essays",
      title: "Essay on Craft",
      text: "Craft is what no other tool can replace.",
    });

    // Create a collection
    await page.getByTestId("new-collection-button").click();
    await page.getByTestId("new-collection-input").fill("Craftsmanship");
    await page.getByTestId("create-collection-submit").click();

    // Open Inbox -> highlight starts uncollected
    await page.getByTestId("library-inbox").click();
    await expect(page.getByTestId("highlight-row")).toHaveCount(1);
    await page.getByTestId("highlight-row").first().click();

    // Move to Craftsmanship via MetadataStrip collection popover
    await page
      .locator("article")
      .getByRole("button", { name: "Inbox" })
      .click();
    await page
      .locator("[data-radix-popper-content-wrapper]")
      .getByRole("button", { name: "Craftsmanship" })
      .click();

    // Inbox is now empty; Craftsmanship collection holds the highlight
    await expect(page.getByTestId("highlight-row")).toHaveCount(0);
    await page
      .locator("[data-testid^='collection-item-']")
      .filter({ hasText: "Craftsmanship" })
      .locator("button")
      .first()
      .click();
    await expect(
      page.getByText("Craft is what no other tool can replace.").first(),
    ).toBeVisible();
  });

  test("promotes a highlight into a full rich-text note", async ({ page }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/promote",
      title: "Writing Well",
      text: "Clear thinking becomes clear writing.",
    });

    await page.getByTestId("library-all-highlights").click();
    await page.getByTestId("highlight-row").first().click();
    await page.getByRole("button", { name: "Send to note" }).click();

    await page.waitForURL((url) => url.pathname.startsWith("/notes/"), {
      timeout: 15_000,
    });
    await expect(page.getByTestId("note-title-input")).toHaveValue(
      "Writing Well",
    );
    await expect(page.locator(".ContentEditable__root").first()).toContainText(
      "Clear thinking becomes clear writing.",
    );
  });

  test("renders a seeded YouTube clip highlight", async ({ page }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      title: "Classic Systems Talk",
      text: "Key insight at 0:42 about distributed consensus.",
      sourceType: "youtube",
      youtubeVideoId: "dQw4w9WgXcQ",
      clipStart: 42,
      clipEnd: 95,
      youtubeChannelTitle: "Systems Channel",
    });

    await page.getByTestId("library-all-highlights").click();
    await page.getByTestId("highlight-row").first().click();
    await expect(page.getByTestId("highlight-detail-quote")).toContainText(
      "YouTube clip 0:42-1:35",
    );
    await expect(page.getByText("Classic Systems Talk").first()).toBeVisible();
    await expect(
      page.getByText("Systems Channel", { exact: true }),
    ).toBeVisible();
  });

  test("opens the command palette and selects a highlight result", async ({
    page,
  }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/article",
      title: "Notes on Reading",
      text: "Every annotation is an act of faith.",
    });

    await page.reload();
    await expect(page.getByTestId("topnav-logo")).toBeVisible();
    await page.keyboard.press("Control+K");

    const searchInput = page.getByTestId("command-palette-input");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("annotation");

    await page.getByTestId("command-highlight-result").first().click();
    await expect(page.getByTestId("highlight-detail-quote")).toContainText(
      "Every annotation is an act of faith.",
    );
  });

  test("resurfaces highlights in Daily Review and converts one into a task", async ({
    page,
  }) => {
    await seedHighlight({
      email: TEST_EMAIL,
      url: "https://example.com/review",
      title: "Spaced Review Source",
      text: "Reviewing old highlights sparks unexpected connections.",
    });

    await page.getByTestId("library-review").click();
    await expect(page.getByTestId("review-view")).toBeVisible();
    await page
      .getByTestId("review-view")
      .getByRole("button", { name: "Highlights" })
      .click();

    await expect(
      page.getByText("Reviewing old highlights sparks unexpected connections."),
    ).toBeVisible();

    await page.getByRole("button", { name: /Turn into task/i }).click();
    await page.getByTestId("library-tasks").click();
    await expect(page.getByTestId("tasks-view")).toContainText(
      "Reviewing old highlights sparks unexpected connections.",
    );
  });

  test("generates an extension pairing code from /?connect=1", async ({
    page,
  }) => {
    await page.goto("/?connect=1");
    await page.getByTestId("generate-pairing-code-button").click();
    const code = await page.getByTestId("pairing-code-value").textContent();
    expect(code?.trim()).toMatch(/^MARG-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  });
});
