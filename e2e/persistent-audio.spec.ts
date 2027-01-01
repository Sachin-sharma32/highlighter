import { expect, test, type Page } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "persistent-audio-e2e@marginalia.dev";

async function installFastTtsMock(page: Page, chunkDurationMs = 2500) {
  await page.addInitScript((durationMs) => {
    (
      window as Window & {
        __MARGINALIA_TEST_TTS__?: { chunkDurationMs?: number };
      }
    ).__MARGINALIA_TEST_TTS__ = { chunkDurationMs: durationMs };
  }, chunkDurationMs);
}

async function createNote(page: Page, title: string, body: string) {
  const prevUrl = page.url();
  await page.getByTestId("new-note-button").click();
  await page.getByTestId("new-note-option").click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.waitForURL((url) => url.toString() !== prevUrl, {
    timeout: 10_000,
  });

  const titleInput = page.getByTestId("note-title-input");
  await expect(titleInput).toBeVisible();
  await expect(titleInput).toHaveValue("Untitled note", { timeout: 10_000 });
  await titleInput.fill(title);

  const editor = page.locator(".ContentEditable__root").first();
  await expect(editor).toBeVisible();
  await editor.click({ position: { x: 40, y: 30 } });
  await expect(editor).toBeFocused();
  await editor.pressSequentially(body);

  const noteRow = page.getByTestId("note-row").filter({ hasText: title });
  await expect(noteRow).toContainText(body.slice(0, 24), { timeout: 10_000 });
  return noteRow;
}

test.describe("Persistent background audio across notes & books", () => {
  test.beforeEach(async () => {
    await resetDb(TEST_EMAIL);
  });

  test("keeps note audio playing across other notes, whiteboards, tasks, and books until another audio starts", async ({
    page,
  }) => {
    await installFastTtsMock(page, 4000);
    await signInAs(page, TEST_EMAIL);

    await page.getByTestId("library-custom-notes").click();
    await expect(page.getByTestId("notes-list")).toBeVisible();

    const noteARow = await createNote(
      page,
      "Morning Essay",
      "First paragraph of the morning essay about deep focus and steady reading habits.",
    );
    const noteBRow = await createNote(
      page,
      "Evening Scratchpad",
      "Second note with distinct ideas to test switching audio cleanly.",
    );

    // Also create a whiteboard to confirm opening a whiteboard does not stop audio.
    await page.getByTestId("new-note-button").click();
    await page.getByTestId("new-whiteboard-option").click();
    await page.getByTestId("whiteboard-title-input").fill("System Map");
    const whiteboardRow = page
      .getByTestId("note-row")
      .filter({ hasText: "System Map" });
    await expect(whiteboardRow).toBeVisible({ timeout: 10_000 });

    // Open Note A and start listening
    await noteARow.locator("button").first().click();
    await expect(page.getByTestId("note-title-input")).toHaveValue(
      "Morning Essay",
    );

    const listenBtn = page.getByTestId("note-tts-listen");
    await listenBtn.click();

    const dock = page.getByTestId("note-tts-dock");
    await expect(dock).toBeVisible({ timeout: 10_000 });
    await expect(dock).toHaveAttribute("data-status", "playing", {
      timeout: 10_000,
    });
    await expect(dock).toHaveAttribute("data-source-kind", "note");
    const noteASourceId = await dock.getAttribute("data-source-id");
    expect(noteASourceId).toBeTruthy();

    // While viewing the playing note, the source jump chip is hidden (already here).
    await expect(page.getByTestId("tts-dock-source")).toHaveCount(0);
    await expect(listenBtn).toContainText("Listening");
    await expect(noteARow.getByTestId("note-row-audio-badge")).toBeVisible();

    // Switch to Note B -> Note A MUST keep playing uninterrupted!
    await noteBRow.locator("button").first().click();
    await expect(page.getByTestId("note-title-input")).toHaveValue(
      "Evening Scratchpad",
    );
    await expect(dock).toHaveAttribute("data-status", "playing");
    await expect(dock).toHaveAttribute("data-source-id", noteASourceId!);
    await expect(page.getByTestId("tts-dock-source")).toContainText(
      "Morning Essay",
    );
    // Note B's own Listen button must show "Listen", NOT "Listening".
    await expect(listenBtn).toContainText("Listen");

    // Open Whiteboard -> Note A STILL keeps playing!
    await whiteboardRow.locator("button").first().click();
    await expect(page.getByTestId("whiteboard-title-input")).toHaveValue(
      "System Map",
    );
    await expect(dock).toHaveAttribute("data-status", "playing");
    await expect(page.getByTestId("tts-dock-source")).toContainText(
      "Morning Essay",
    );

    // Navigate to Tasks and Books -> Note A STILL keeps playing!
    await page.getByTestId("library-tasks").click();
    await expect(dock).toHaveAttribute("data-status", "playing");
    await page.getByTestId("library-books").click();
    await expect(page.getByTestId("books-view")).toBeVisible();
    await expect(dock).toHaveAttribute("data-status", "playing");

    // Clicking the dock's source chip jumps right back to Note A
    await page.getByTestId("tts-dock-source").click();
    await expect(page.getByTestId("note-title-input")).toHaveValue(
      "Morning Essay",
    );
    await expect(dock).toHaveAttribute("data-status", "playing");
    await expect(page.getByTestId("tts-dock-source")).toHaveCount(0);
    await expect(listenBtn).toContainText("Listening");

    // Switch to Note B and explicitly start Note B's audio -> switches smoothly
    await noteBRow.locator("button").first().click();
    await expect(page.getByTestId("note-title-input")).toHaveValue(
      "Evening Scratchpad",
    );
    await listenBtn.click();
    await expect(dock).toHaveAttribute("data-status", "playing");
    await expect(dock).not.toHaveAttribute("data-source-id", noteASourceId!);
    await expect(listenBtn).toContainText("Listening");

    // Return to Note A -> Note A saved a "Paused" checkpoint when interrupted,
    // while Note B keeps playing in the background!
    await noteARow.locator("button").first().click();
    await expect(page.getByTestId("note-title-input")).toHaveValue(
      "Morning Essay",
    );
    await expect(dock).toHaveAttribute("data-status", "playing");
    await expect(page.getByTestId("tts-dock-source")).toContainText(
      "Evening Scratchpad",
    );
    await expect(listenBtn).toContainText("Paused");

    // Stop clears playback cleanly
    await page.getByTestId("note-tts-stop").click();
    await expect(dock).toHaveCount(0);
  });

  test("keeps book audio playing after closing the book, auto-advances chapters in background, and saves exact bookmark", async ({
    page,
  }) => {
    // Fast chunks so Chapter 1 finishes quickly in the background and advances to Chapter 2.
    // Note: parsePlainBook splits markdown chapters once the current buffer exceeds 400 chars.
    await installFastTtsMock(page, 500);
    await signInAs(page, TEST_EMAIL);

    await page.getByTestId("library-books").click();
    await expect(page.getByTestId("books-view")).toBeVisible();

    const ch1Text =
      "Short opening line for chapter one exploring persistent reading habits and steady focus across every view in the workspace. ".repeat(
        4,
      );
    const ch2Paragraphs = [
      "Second chapter continues with distinctive word serendipity right near the start.",
      "Paragraph two of chapter two keeps the narrator speaking steadily in the background.",
      "Paragraph three gives plenty of time to verify background chapter advancement.",
      "Paragraph four confirms pause and automatic bookmark saving remain accurate.",
      "Paragraph five ensures playback stays active while we inspect the UI.",
      "Paragraph six wraps up the chapter gently for the listener.",
    ].join("\n\n");
    const bookMarkdown = `# Chapter One: Opening\n\n${ch1Text}\n\n# Chapter Two: Continuation\n\n${ch2Paragraphs}`;

    await page.locator('input[type="file"]').setInputFiles({
      name: "Background_Audio_Book.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(bookMarkdown, "utf8"),
    });

    await page.waitForURL((url) => url.pathname.startsWith("/books/"), {
      timeout: 20_000,
    });
    const body = page.getByTestId("book-chapter-body");
    await expect(body).toContainText("Short opening line", { timeout: 10_000 });

    // Start listening in Chapter 1
    await page.getByTestId("note-tts-listen").click();
    const dock = page.getByTestId("note-tts-dock");
    await expect(dock).toBeVisible({ timeout: 10_000 });
    await expect(dock).toHaveAttribute("data-status", "playing", {
      timeout: 10_000,
    });
    await expect(dock).toHaveAttribute("data-source-kind", "book");

    // Close the book using the Books back button -> NO leave modal should appear!
    await page
      .getByTestId("book-reader")
      .getByRole("button", { name: "Books" })
      .click();
    await expect(page.getByTestId("books-view")).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByText("Save your bookmark before leaving?"),
    ).toHaveCount(0);

    // Book card shows live Listening badge and dock keeps playing!
    const bookCard = page
      .getByTestId("book-card")
      .filter({ hasText: "Background Audio Book" });
    await expect(bookCard.getByTestId("book-card-audio-badge")).toBeVisible();
    await expect(dock).toHaveAttribute("data-status", "playing");

    // Navigate over to Notes while the book keeps playing in the background
    await page.getByTestId("library-custom-notes").click();
    await expect(page.getByTestId("notes-list")).toBeVisible();
    await expect(dock).toHaveAttribute("data-status", "playing");

    // Wait for Chapter 1 to finish and seamlessly auto-advance to Chapter 2 in the background!
    const dockSource = page.getByTestId("tts-dock-source");
    await expect(dockSource).toContainText("Ch 2", { timeout: 15_000 });
    await expect(dock).toHaveAttribute("data-status", "playing");

    // Pause the book from the global dock while still on Notes
    await page.getByTestId("note-tts-play-pause").click();
    await expect(dock).toHaveAttribute("data-status", "paused");

    // Click the book source chip in the dock -> returns straight to Chapter 2!
    await dockSource.click();
    await expect(page.getByTestId("book-reader")).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByTestId("book-chapter-body")).toContainText(
      "serendipity",
      { timeout: 10_000 },
    );

    // Verify auto-bookmark was persisted for Chapter 2!
    await page.getByTestId("book-bookmark-toggle").click();
    const popover = page.locator("[data-radix-popper-content-wrapper]");
    await expect(popover).toContainText("Ch 2", { timeout: 10_000 });
    await expect(popover).toContainText("Jump to");

    // Reload and verify the saved book chapter, bookmark ribbon, and Paused state persist
    await page.reload();
    await expect(page.getByTestId("book-chapter-body")).toContainText(
      "serendipity",
      { timeout: 10_000 },
    );
    await expect(page.getByTestId("note-tts-listen")).toContainText("Paused", {
      timeout: 10_000,
    });
    await expect(
      page.getByTestId("book-chapter-body").locator("span[data-book-bookmark]"),
    ).toHaveCount(1);
  });

  test("preserves manual book bookmark reminder when an unrelated note is playing and stops audio on delete", async ({
    page,
  }) => {
    await installFastTtsMock(page, 6000);
    await signInAs(page, TEST_EMAIL);

    // Create and start listening to a Note
    await page.getByTestId("library-custom-notes").click();
    const noteRow = await createNote(
      page,
      "Background Study Note",
      "A calm note that plays in the background while reading a book manually.",
    );
    await noteRow.locator("button").first().click();
    await page.getByTestId("note-tts-listen").click();

    const dock = page.getByTestId("note-tts-dock");
    await expect(dock).toHaveAttribute("data-status", "playing", {
      timeout: 10_000,
    });

    // Upload a multi-page book while the note plays in the background
    await page.getByTestId("library-books").click();
    const longChapter =
      "Manual reading pages should still ask to bookmark when the book itself is not being narrated. ".repeat(
        45,
      );
    await page.locator('input[type="file"]').setInputFiles({
      name: "Manual_Reading_Book.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(`# Chapter One\n\n${longChapter}`, "utf8"),
    });
    await page.waitForURL((url) => url.pathname.startsWith("/books/"), {
      timeout: 20_000,
    });
    await expect(page.getByTestId("book-chapter-body")).toContainText(
      "Manual reading pages",
      { timeout: 10_000 },
    );

    // Flip a page manually (without starting Book audio) and try leaving
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page
      .getByTestId("book-reader")
      .getByRole("button", { name: "Books" })
      .click();

    // Bookmark reminder MUST still show because the Note is playing, NOT this Book!
    await expect(
      page.getByText("Save your bookmark before leaving?"),
    ).toBeVisible();
    await expect(dock).toHaveAttribute("data-status", "playing");

    await page.getByRole("button", { name: "Leave without bookmark" }).click();
    await expect(page.getByTestId("books-view")).toBeVisible();
    await expect(dock).toHaveAttribute("data-status", "playing");

    // Jump back to the playing note and delete it -> audio stops cleanly!
    await page.getByTestId("tts-dock-source").click();
    await expect(page.getByTestId("note-title-input")).toHaveValue(
      "Background Study Note",
    );
    await page
      .getByTestId("note-detail")
      .getByRole("button", { name: "Delete note" })
      .click();
    await page.getByRole("button", { name: "Move to Archive" }).click();
    await expect(dock).toHaveCount(0);

    // Open the book, start listening, go back to Bookshelf (audio keeps playing),
    // and delete the playing book -> audio stops cleanly!
    await page.getByTestId("library-books").click();
    const bookCard = page
      .getByTestId("book-card")
      .filter({ hasText: "Manual Reading Book" });
    await bookCard.locator("button").first().click();
    await expect(page.getByTestId("book-chapter-body")).toContainText(
      "Manual reading pages",
      { timeout: 10_000 },
    );
    await page.getByTestId("note-tts-listen").click();
    await expect(dock).toHaveAttribute("data-status", "playing", {
      timeout: 10_000,
    });
    await page
      .getByTestId("book-reader")
      .getByRole("button", { name: "Books" })
      .click();
    await expect(page.getByTestId("books-view")).toBeVisible();
    await expect(dock).toHaveAttribute("data-status", "playing");

    await bookCard
      .getByRole("button", { name: /Delete/i })
      .click({ force: true });
    await page.getByRole("button", { name: "Move to Archive" }).click();
    await expect(dock).toHaveCount(0);
  });
});
