import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "books-e2e@marginalia.dev";

async function buildSampleEpubBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip");
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Calibre Formatting Test Book</dc:title>
    <dc:creator>Test Author</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`,
  );
  zip.file(
    "OEBPS/ch1.xhtml",
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Contents</title></head><body>
      <h1>Contents</h1>
      <div></div><div><span><span><p><span>2 THE GOD HYPOTHESIS</span></p></span></span></div>
      <blockquote><blockquote><blockquote><div></div><div><span><span><p><span>Polytheism</span></p></span></span></div></blockquote></blockquote></blockquote>
      <blockquote><blockquote><blockquote><div></div><div><span><span><p><span>Monotheism</span></p></span></span></div></blockquote></blockquote></blockquote>
      <blockquote><blockquote><blockquote><div></div><div><span><span><p><span>NOMA</span></p></span></span></div></blockquote></blockquote></blockquote>
    </body></html>`,
  );
  const filler =
    "Scientific inquiry rewards careful observation, clear falsifiable hypotheses, and open debate among readers. ".repeat(
      35,
    );
  zip.file(
    "OEBPS/ch2.xhtml",
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 1</title></head><body>
      <h1>Chapter 1: Wonder</h1>
      <blockquote><blockquote><p><span><span>Strange is our situation here on Earth. Each of us comes for a short visit.</span></span></p></blockquote></blockquote>
      <p>– ALBERT EINSTEIN</p>
      <table><tbody>
        <tr><td><p>New Zealand</p></td><td><p>1893</p></td></tr>
        <tr><td><p>Norway</p></td><td><p>1913</p></td></tr>
      </tbody></table>
      <p>${filler}</p>
      <p>Distinctive concluding passage with the word serendipity.</p>
    </body></html>`,
  );
  return Buffer.from(await zip.generateAsync({ type: "uint8array" }));
}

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

  test("renders Calibre nested-blockquote EPUB cleanly with zero stacked lines, supports pagination and persistent highlights", async ({
    page,
  }) => {
    const epubBuffer = await buildSampleEpubBuffer();
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: "Calibre_Formatting_Test.epub",
      mimeType: "application/epub+zip",
      buffer: epubBuffer,
    });

    await page.waitForURL((url) => url.pathname.startsWith("/books/"), {
      timeout: 20_000,
    });
    const body = page.getByTestId("book-chapter-body");
    await expect(body).toContainText("Polytheism", { timeout: 10_000 });

    // Chapter 1 (Contents): triple-nested blockquotes must be converted to clean
    // .book-indented paragraphs with ZERO blockquote borders!
    const ch1Audit = await body.evaluate((el) => {
      const bqCount = el.querySelectorAll("blockquote").length;
      const nestedBqCount = el.querySelectorAll("blockquote blockquote").length;
      const indented = Array.from(el.querySelectorAll("p.book-indented")).map(
        (p) => ({
          text: p.textContent?.trim(),
          borderLeftWidth: getComputedStyle(p).borderLeftWidth,
        }),
      );
      return { bqCount, nestedBqCount, indented };
    });
    expect(ch1Audit.bqCount).toBe(0);
    expect(ch1Audit.nestedBqCount).toBe(0);
    expect(ch1Audit.indented.map((x) => x.text)).toEqual([
      "Polytheism",
      "Monotheism",
      "NOMA",
    ]);
    for (const item of ch1Audit.indented) {
      expect(item.borderLeftWidth).toBe("0px");
    }

    // Navigate to Chapter 2 via Table of Contents
    await page.getByRole("button", { name: /Contents/i }).click();
    await page
      .locator("aside button")
      .filter({ hasText: "Chapter 1: Wonder" })
      .click();
    await expect(body).toContainText(
      "Strange is our situation here on Earth.",
      {
        timeout: 10_000,
      },
    );

    // Double-nested prose quote must flatten to exactly ONE blockquote (zero nested!)
    const ch2Audit = await body.evaluate((el) => ({
      bqCount: el.querySelectorAll("blockquote").length,
      nestedBqCount: el.querySelectorAll("blockquote blockquote").length,
      tableRows: el.querySelectorAll("table tr").length,
    }));
    expect(ch2Audit.bqCount).toBe(1);
    expect(ch2Audit.nestedBqCount).toBe(0);
    expect(ch2Audit.tableRows).toBe(2);

    // Multi-page pagination: Next page increments indicator cleanly
    const pageIndicator = page.getByTestId("book-page-indicator");
    await expect(pageIndicator).toContainText("Page 1 of");
    const initialIndicator = await pageIndicator.innerText();
    const totalMatch = initialIndicator.match(/Page 1 of (\d+)/);
    const totalPages = totalMatch ? Number(totalMatch[1]) : 1;
    expect(totalPages).toBeGreaterThan(1);

    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(pageIndicator).toContainText(`Page 2 of ${totalPages}`);
    await page.getByRole("button", { name: "Prev", exact: true }).click();
    await expect(pageIndicator).toContainText(`Page 1 of ${totalPages}`);

    // Select a phrase inside the prose quote, save a highlight, reload, and verify persistence
    await body.evaluate((el) => {
      const bq = el.querySelector("blockquote p");
      const textNode = bq?.firstChild;
      if (!textNode) throw new Error("Missing blockquote text node");
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, 24);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    });
    await body.dispatchEvent("mouseup");
    const toolbar = page.getByTestId("book-highlight-toolbar");
    await expect(toolbar).toBeVisible();
    await toolbar.getByRole("button", { name: "Highlight Amber" }).click();
    await expect(body.locator("mark[data-book-hl]")).toHaveCount(1);

    // Reload and verify the saved book highlight survives refresh
    const currentUrl = page.url();
    await page.goto(currentUrl);
    await expect(page.getByTestId("book-chapter-body")).toContainText(
      "Strange is our situation here on Earth.",
      { timeout: 10_000 },
    );
    await expect(
      page.getByTestId("book-chapter-body").locator("mark[data-book-hl]"),
    ).toHaveCount(1);
  });
});
