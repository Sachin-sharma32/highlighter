import JSZip from "jszip";

export type ParsedBookChapter = {
  index: number;
  title: string;
  html: string;
  plainText: string;
};

export type ParsedBook = {
  title: string;
  author?: string;
  format: "epub" | "txt" | "md";
  chapters: ParsedBookChapter[];
  totalChars: number;
};

const MAX_CHAPTER_TEXT_CHARS = 45_000;

const ALLOWED_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "ul",
  "ol",
  "li",
  "em",
  "i",
  "strong",
  "b",
  "u",
  "s",
  "del",
  "code",
  "pre",
  "br",
  "hr",
  "sup",
  "sub",
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "section",
  "div",
  "span",
]);

const DROP_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "iframe",
  "object",
  "embed",
  "svg",
  "img",
  "figure",
  "figcaption",
  "audio",
  "video",
  "canvas",
  "head",
  "meta",
  "link",
]);

function resolveRelativePath(baseFile: string, href: string): string {
  const cleanHref = href.split("#")[0]?.split("?")[0] ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(cleanHref);
  } catch {
    decoded = cleanHref;
  }
  const baseParts = baseFile.split("/").slice(0, -1);
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") baseParts.pop();
    else baseParts.push(part);
  }
  return baseParts.join("/");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeNode(node: Node, outDoc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return outDoc.createTextNode(node.textContent ?? "");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (DROP_TAGS.has(tag)) return null;

  // Unwrap disallowed container tags while keeping readable inner text.
  if (!ALLOWED_TAGS.has(tag)) {
    const frag = outDoc.createDocumentFragment();
    for (const child of Array.from(el.childNodes)) {
      const clean = sanitizeNode(child, outDoc);
      if (clean) frag.appendChild(clean);
    }
    return frag;
  }

  const cleanEl = outDoc.createElement(tag);

  // Only keep safe http(s) links; strip all inline styles/classes/handlers
  // and unwrap decorative non-http anchors (such as EPUB TOC self-links).
  if (tag === "a") {
    const href = el.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) {
      const frag = outDoc.createDocumentFragment();
      for (const child of Array.from(el.childNodes)) {
        const clean = sanitizeNode(child, outDoc);
        if (clean) frag.appendChild(clean);
      }
      return frag;
    }
    cleanEl.setAttribute("href", href);
    cleanEl.setAttribute("target", "_blank");
    cleanEl.setAttribute("rel", "noopener noreferrer");
  }

  for (const child of Array.from(el.childNodes)) {
    const clean = sanitizeNode(child, outDoc);
    if (clean) cleanEl.appendChild(clean);
  }

  return cleanEl;
}

function normalizeHeadingText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const HEADING_WRAPPER_TAGS = new Set([
  "DIV",
  "SECTION",
  "HEADER",
  "ARTICLE",
  "MAIN",
]);

function isDuplicateChapterHeading(
  blockText: string,
  tagName: string,
  chapterTitle: string,
  afterRemovedMarker = false,
): boolean {
  const cleanBlock = blockText.replace(/\s+/g, " ").trim();
  if (!cleanBlock || cleanBlock.length > 110) return false;
  const isHeadingTag =
    /^H[1-6]$/.test(tagName) || (afterRemovedMarker && cleanBlock.length <= 80);
  const normBlock = normalizeHeadingText(cleanBlock);
  const normTitle = normalizeHeadingText(chapterTitle);
  if (!normBlock || !normTitle) return false;

  // Exact match with the chapter title (e.g. "Chapter 1: Don't Try").
  if (normBlock === normTitle) return true;

  // Bare chapter/part indicator (e.g. "CHAPTER 1", "Chapter One", "1", "Part II").
  if (
    /^(?:chapter|ch|part|section|book)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)$/.test(
      normBlock,
    ) ||
    (isHeadingTag && /^\d+$/.test(normBlock))
  ) {
    return true;
  }

  // Heading fragment contained in the full chapter title (e.g. title is
  // "Chapter 1: Don't Try" and leading <h2> or <p> is "Don't Try").
  if (
    (isHeadingTag || cleanBlock.length <= 60) &&
    normBlock.length >= 2 &&
    normTitle.includes(normBlock)
  ) {
    return true;
  }

  // Title contained inside a combined heading (e.g. "Chapter 1 - Don't Try").
  if (isHeadingTag && normTitle.length >= 3 && normBlock.includes(normTitle)) {
    return true;
  }

  return false;
}

function getLeadingLeafBlocks(root: Element, limit = 6): Element[] {
  const blocks: Element[] = [];

  const visit = (el: Element): boolean => {
    for (const child of Array.from(el.children)) {
      if (blocks.length >= limit) return false;
      const tag = child.tagName.toUpperCase();
      if (HEADING_WRAPPER_TAGS.has(tag)) {
        // Recurse into wrapper tags like <section>/<div>/<header> so EPUBs
        // that wrap chapter titles still get deduplicated cleanly.
        if (!visit(child)) return false;
        continue;
      }
      const text = (child.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      if (/^(?:H[1-6]|P)$/.test(tag)) {
        blocks.push(child);
      } else {
        return false;
      }
    }
    return true;
  };

  visit(root);
  return blocks;
}

function removeEmptyAncestors(el: Element, stopAt: Element): void {
  let current: Element | null = el.parentElement;
  el.remove();
  while (current && current !== stopAt) {
    const parent: Element | null = current.parentElement;
    const text = (current.textContent ?? "").trim();
    if (text === "" && current.children.length === 0) {
      current.remove();
      current = parent;
    } else {
      break;
    }
  }
}

/**
 * Cleans chapter HTML for display in the reader (also works on already-stored
 * books): unwraps decorative internal/href-less <a> links and removes leading
 * heading blocks that duplicate the displayed chapter title or number (even
 * when wrapped inside <section>, <div>, or <header>).
 */
export function cleanChapterHtml(
  rawHtml: string,
  chapterTitle: string,
): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return rawHtml;

  // Unwrap non-http(s) anchors so EPUB headings never render as orange links.
  for (const a of Array.from(root.querySelectorAll("a"))) {
    const href = a.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) {
      const parent = a.parentNode;
      if (!parent) continue;
      while (a.firstChild) parent.insertBefore(a.firstChild, a);
      parent.removeChild(a);
    }
  }

  // Peel through <section>/<div>/<header> wrappers and strip up to 4 leading
  // duplicate chapter number / title blocks.
  const leading = getLeadingLeafBlocks(root, 6);
  let removed = 0;
  for (const block of leading) {
    if (removed >= 4) break;
    const tag = block.tagName.toUpperCase();
    const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!isDuplicateChapterHeading(text, tag, chapterTitle, removed > 0)) {
      break;
    }
    removeEmptyAncestors(block, root);
    removed += 1;
  }

  return root.innerHTML.trim();
}

function sanitizeChapterHtml(rawHtml: string): {
  html: string;
  plainText: string;
  inferredTitle?: string;
} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, "text/html");
  const outDoc = document.implementation.createHTMLDocument("");
  const container = outDoc.createElement("div");

  const headingEl = doc.body.querySelector("h1, h2, h3");
  const inferredTitle =
    headingEl?.textContent?.replace(/\s+/g, " ").trim() || undefined;

  for (const child of Array.from(doc.body.childNodes)) {
    const clean = sanitizeNode(child, outDoc);
    if (clean) container.appendChild(clean);
  }

  const plainText = (container.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    html: container.innerHTML.trim(),
    plainText,
    inferredTitle:
      inferredTitle && inferredTitle.length <= 120 ? inferredTitle : undefined,
  };
}

function splitLargeHtmlChapter(
  title: string,
  html: string,
  plainText: string,
): Array<{ title: string; html: string; plainText: string }> {
  if (plainText.length <= MAX_CHAPTER_TEXT_CHARS) {
    return [{ title, html, plainText }];
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) {
    return [{ title, html, plainText }];
  }

  const parts: Array<{ title: string; html: string; plainText: string }> = [];
  let currentHtml = "";
  let currentText = "";
  let partNum = 1;

  const flush = () => {
    const trimmedText = currentText.replace(/\s+/g, " ").trim();
    if (!trimmedText) return;
    parts.push({
      title: partNum === 1 ? title : `${title} (${partNum})`,
      html: currentHtml,
      plainText: trimmedText,
    });
    partNum += 1;
    currentHtml = "";
    currentText = "";
  };

  for (const child of Array.from(root.children)) {
    const blockHtml = child.outerHTML;
    const blockText = (child.textContent ?? "").replace(/\s+/g, " ").trim();
    if (
      currentText.length > 0 &&
      currentText.length + blockText.length > MAX_CHAPTER_TEXT_CHARS
    ) {
      flush();
    }
    currentHtml += blockHtml;
    currentText += (currentText ? " " : "") + blockText;
  }
  flush();

  return parts.length > 0 ? parts : [{ title, html, plainText }];
}

function titleFromFilename(name: string): string {
  return (
    name
      .replace(/\.(epub|txt|md|markdown)$/i, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() || "Untitled book"
  );
}

async function parseEpub(file: File): Promise<ParsedBook> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());

  const containerFile = zip.file("META-INF/container.xml");
  if (!containerFile) {
    throw new Error("Invalid EPUB file (missing META-INF/container.xml).");
  }

  const xmlParser = new DOMParser();
  const containerXml = xmlParser.parseFromString(
    await containerFile.async("string"),
    "application/xml",
  );
  const rootfileEl = containerXml.querySelector("rootfile");
  const opfPath = rootfileEl?.getAttribute("full-path");
  if (!opfPath) {
    throw new Error("Invalid EPUB file (missing package path).");
  }

  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error("Invalid EPUB file (missing content.opf).");
  }

  const opfXml = xmlParser.parseFromString(
    await opfFile.async("string"),
    "application/xml",
  );

  // Extract metadata (title & author)
  const titleEl =
    opfXml.getElementsByTagName("dc:title")[0] ?? opfXml.querySelector("title");
  const authorEl =
    opfXml.getElementsByTagName("dc:creator")[0] ??
    opfXml.querySelector("creator");

  const title = titleEl?.textContent?.trim() || titleFromFilename(file.name);
  const author = authorEl?.textContent?.trim() || undefined;

  // Map manifest items by id -> { href, mediaType, properties }
  const manifest = new Map<
    string,
    { href: string; mediaType: string; properties: string }
  >();
  for (const item of Array.from(opfXml.querySelectorAll("manifest > item"))) {
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (!id || !href) continue;
    manifest.set(id, {
      href,
      mediaType: item.getAttribute("media-type") ?? "",
      properties: item.getAttribute("properties") ?? "",
    });
  }

  // Extract human-readable chapter titles from NCX or EPUB3 Nav when available.
  const tocTitles = new Map<string, string>();
  const ncxEntry = Array.from(manifest.values()).find(
    (m) => m.mediaType === "application/x-dtbncx+xml",
  );
  if (ncxEntry) {
    const ncxPath = resolveRelativePath(opfPath, ncxEntry.href);
    const ncxFile = zip.file(ncxPath);
    if (ncxFile) {
      const ncxXml = xmlParser.parseFromString(
        await ncxFile.async("string"),
        "application/xml",
      );
      for (const np of Array.from(ncxXml.querySelectorAll("navPoint"))) {
        const label = np
          .querySelector("navLabel > text")
          ?.textContent?.replace(/\s+/g, " ")
          .trim();
        const src = np.querySelector("content")?.getAttribute("src");
        if (label && src) {
          const abs = resolveRelativePath(ncxPath, src);
          if (!tocTitles.has(abs)) tocTitles.set(abs, label);
        }
      }
    }
  }

  const navEntry = Array.from(manifest.values()).find((m) =>
    m.properties.split(/\s+/).includes("nav"),
  );
  if (navEntry) {
    const navPath = resolveRelativePath(opfPath, navEntry.href);
    const navFile = zip.file(navPath);
    if (navFile) {
      const navDoc = new DOMParser().parseFromString(
        await navFile.async("string"),
        "text/html",
      );
      for (const a of Array.from(navDoc.querySelectorAll("nav a[href]"))) {
        const label = a.textContent?.replace(/\s+/g, " ").trim();
        const href = a.getAttribute("href");
        if (label && href) {
          const abs = resolveRelativePath(navPath, href);
          if (!tocTitles.has(abs)) tocTitles.set(abs, label);
        }
      }
    }
  }

  // Walk spine in exact reading order.
  const spineIds = Array.from(opfXml.querySelectorAll("spine > itemref"))
    .map((el) => el.getAttribute("idref"))
    .filter((id): id is string => Boolean(id));

  const chapters: ParsedBookChapter[] = [];
  let totalChars = 0;

  for (const idref of spineIds) {
    const item = manifest.get(idref);
    if (!item) continue;
    // Skip navigation document if listed in spine.
    if (item.properties.split(/\s+/).includes("nav")) continue;

    const fullPath = resolveRelativePath(opfPath, item.href);
    const entry = zip.file(fullPath);
    if (!entry) continue;

    const raw = await entry.async("string");
    const { html, plainText, inferredTitle } = sanitizeChapterHtml(raw);
    if (!plainText || plainText.length < 15) continue;

    const baseTitle =
      tocTitles.get(fullPath) ||
      inferredTitle ||
      `Chapter ${chapters.length + 1}`;

    const cleanedHtml = cleanChapterHtml(html, baseTitle);
    const chunks = splitLargeHtmlChapter(baseTitle, cleanedHtml, plainText);
    for (const ch of chunks) {
      chapters.push({
        index: chapters.length,
        title: ch.title,
        html: ch.html,
        plainText: ch.plainText,
      });
      totalChars += ch.plainText.length;
    }
  }

  if (chapters.length === 0) {
    throw new Error("No readable text chapters were found in this EPUB.");
  }

  return {
    title,
    author,
    format: "epub",
    chapters,
    totalChars,
  };
}

function plainLinesToHtml(text: string): string {
  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  return blocks
    .map((block) => {
      const heading = block.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        const level = Math.min(4, heading[1].length);
        return `<h${level}>${escapeHtml(heading[2])}</h${level}>`;
      }
      if (block.startsWith("> ")) {
        const q = block
          .split("\n")
          .map((l) => l.replace(/^>\s?/, ""))
          .join(" ");
        return `<blockquote><p>${escapeHtml(q)}</p></blockquote>`;
      }
      return `<p>${escapeHtml(block).replace(/\n/g, "<br/>")}</p>`;
    })
    .join("");
}

async function parsePlainBook(
  file: File,
  format: "txt" | "md",
): Promise<ParsedBook> {
  const raw = (await file.text()).replace(/\r\n/g, "\n").trim();
  if (!raw) {
    throw new Error("This file is empty.");
  }

  const title = titleFromFilename(file.name);
  const rawBlocks = raw
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const chapters: ParsedBookChapter[] = [];
  let bufBlocks: string[] = [];
  let bufChars = 0;
  let currentTitle = "Chapter 1";

  const flush = () => {
    if (bufBlocks.length === 0) return;
    const joined = bufBlocks.join("\n\n");
    const html = plainLinesToHtml(joined);
    const plainText = joined.replace(/\s+/g, " ").trim();
    if (plainText) {
      chapters.push({
        index: chapters.length,
        title: currentTitle,
        html,
        plainText,
      });
    }
    bufBlocks = [];
    bufChars = 0;
  };

  for (const block of rawBlocks) {
    const isMdChapter = format === "md" && /^#{1,2}\s+/.test(block);
    const isTxtChapter =
      format === "txt" &&
      /^(?:chapter|part|book)\s+(?:\d+|[ivxlcdm]+)\b/i.test(block) &&
      block.length < 90;

    if ((isMdChapter || isTxtChapter) && bufChars > 400) {
      flush();
      currentTitle = block.replace(/^#{1,2}\s+/, "").trim();
    } else if (bufChars + block.length > MAX_CHAPTER_TEXT_CHARS) {
      flush();
      currentTitle = `Section ${chapters.length + 1}`;
    }

    if (chapters.length === 0 && bufBlocks.length === 0) {
      if (isMdChapter || isTxtChapter) {
        currentTitle = block.replace(/^#{1,2}\s+/, "").trim();
      }
    }

    bufBlocks.push(block);
    bufChars += block.length;
  }
  flush();

  const totalChars = chapters.reduce((sum, c) => sum + c.plainText.length, 0);

  return {
    title,
    format,
    chapters,
    totalChars,
  };
}

export async function parseBookFile(file: File): Promise<ParsedBook> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".epub")) return parseEpub(file);
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    return parsePlainBook(file, "md");
  }
  if (lower.endsWith(".txt")) return parsePlainBook(file, "txt");
  throw new Error(
    "Unsupported file type. Please upload an .epub, .txt, or .md book.",
  );
}
