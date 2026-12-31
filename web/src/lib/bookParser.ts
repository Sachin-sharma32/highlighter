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

// Keep chapters whole whenever possible (normal book chapters are 40k–150k chars).
// Split only genuinely enormous sections so each Convex doc stays safely under 1 MiB.
const MAX_CHAPTER_HTML_BYTES = 380_000;
const MAX_CHAPTER_TEXT_BYTES = 320_000;
const MAX_PLAIN_BOOK_CHAPTER_CHARS = 220_000;

const utf8Encoder = new TextEncoder();
function utf8Bytes(s: string): number {
  return utf8Encoder.encode(s).length;
}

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

function splitHref(
  baseFile: string,
  href: string,
): {
  filePath: string;
  fragment: string | null;
} {
  const [withoutQuery = ""] = href.split("?");
  const hashIdx = withoutQuery.indexOf("#");
  const rawFrag = hashIdx >= 0 ? withoutQuery.slice(hashIdx + 1) : "";
  let fragment: string | null = null;
  if (rawFrag) {
    try {
      fragment = decodeURIComponent(rawFrag).trim() || null;
    } catch {
      fragment = rawFrag.trim() || null;
    }
  }
  return {
    filePath: resolveRelativePath(baseFile, withoutQuery),
    fragment,
  };
}

function splitLargeHtmlChapter(
  title: string,
  html: string,
  plainText: string,
): Array<{ title: string; html: string; plainText: string }> {
  if (
    utf8Bytes(html) <= MAX_CHAPTER_HTML_BYTES &&
    utf8Bytes(plainText) <= MAX_CHAPTER_TEXT_BYTES
  ) {
    return [{ title, html, plainText }];
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) {
    return [{ title, html, plainText }];
  }

  // Peel single wrapper containers (<section>/<div>) so we can split at real
  // paragraph/heading boundaries instead of treating the whole chapter as 1 node.
  let container: Element = root;
  while (
    container.children.length === 1 &&
    HEADING_WRAPPER_TAGS.has(container.children[0].tagName.toUpperCase())
  ) {
    container = container.children[0];
  }

  const parts: Array<{ title: string; html: string; plainText: string }> = [];
  let currentHtml = "";
  let currentText = "";
  let currentHtmlBytes = 0;
  let currentTextBytes = 0;
  let partNum = 1;

  const flush = () => {
    const trimmedText = currentText.replace(/\s+/g, " ").trim();
    if (!trimmedText) return;
    parts.push({
      title: partNum === 1 ? title : `${title} (Part ${partNum})`,
      html: currentHtml,
      plainText: trimmedText,
    });
    partNum += 1;
    currentHtml = "";
    currentText = "";
    currentHtmlBytes = 0;
    currentTextBytes = 0;
  };

  for (const child of Array.from(container.children)) {
    const blockHtml = child.outerHTML;
    const blockText = (child.textContent ?? "").replace(/\s+/g, " ").trim();
    const blockHtmlBytes = utf8Bytes(blockHtml);
    const blockTextBytes = utf8Bytes(blockText);
    if (
      currentText.length > 0 &&
      (currentHtmlBytes + blockHtmlBytes > MAX_CHAPTER_HTML_BYTES ||
        currentTextBytes + blockTextBytes > MAX_CHAPTER_TEXT_BYTES)
    ) {
      flush();
    }
    currentHtml += blockHtml;
    currentText += (currentText ? " " : "") + blockText;
    currentHtmlBytes += blockHtmlBytes;
    currentTextBytes += blockTextBytes + 1;
  }
  flush();

  return parts.length > 0 ? parts : [{ title, html, plainText }];
}

type RawTocEntry = {
  label: string;
  filePath: string;
  fragment: string | null;
  depth: number;
};

const CHAPTER_LABEL_RE =
  /^(?:\d+[\s.:—–-]|chapter\b|ch\.?\s*\d|part\b|book\b|appendix\b|epilogue\b|prologue\b|preface\b|foreword\b|introduction\b|afterword\b|notes\b|bibliography\b|index\b)/i;

function parseNcxToc(ncxXml: Document, ncxPath: string): RawTocEntry[] {
  const entries: RawTocEntry[] = [];

  const walk = (parent: Element, depth: number) => {
    for (const child of Array.from(parent.children)) {
      if (child.localName !== "navPoint") continue;
      const labelEl = Array.from(child.children).find(
        (c) => c.localName === "navLabel",
      );
      const textEl = labelEl
        ? Array.from(labelEl.children).find((c) => c.localName === "text")
        : null;
      const contentEl = Array.from(child.children).find(
        (c) => c.localName === "content",
      );
      const label = textEl?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      const src = contentEl?.getAttribute("src") ?? "";
      if (label && src) {
        const { filePath, fragment } = splitHref(ncxPath, src);
        entries.push({ label, filePath, fragment, depth });
      }
      walk(child, depth + 1);
    }
  };

  const navMap = Array.from(ncxXml.documentElement.children).find(
    (c) => c.localName === "navMap",
  );
  if (navMap) walk(navMap, 0);
  return entries;
}

function parseNavToc(navDoc: Document, navPath: string): RawTocEntry[] {
  const entries: RawTocEntry[] = [];
  const navs = Array.from(navDoc.querySelectorAll("nav"));
  const navEl =
    navs.find(
      (n) =>
        n.getAttribute("epub:type")?.split(/\s+/).includes("toc") ||
        n.getAttribute("role") === "doc-toc",
    ) ?? navs[0];
  if (!navEl) return entries;

  const walkList = (list: Element, depth: number) => {
    for (const li of Array.from(list.children)) {
      if (li.tagName.toUpperCase() !== "LI") continue;
      const link = Array.from(li.children).find(
        (c) => c.tagName.toUpperCase() === "A" && c.getAttribute("href"),
      );
      if (link) {
        const label = link.textContent?.replace(/\s+/g, " ").trim() ?? "";
        const href = link.getAttribute("href") ?? "";
        if (label && href) {
          const { filePath, fragment } = splitHref(navPath, href);
          entries.push({ label, filePath, fragment, depth });
        }
      }
      const nested = Array.from(li.children).find((c) =>
        /^(?:OL|UL)$/.test(c.tagName.toUpperCase()),
      );
      if (nested) walkList(nested, depth + 1);
    }
  };

  const topList = Array.from(navEl.children).find((c) =>
    /^(?:OL|UL)$/.test(c.tagName.toUpperCase()),
  );
  if (topList) walkList(topList, 0);
  return entries;
}

/**
 * Selects real chapter-level TOC entries:
 * - Always keeps top-level (depth 0) entries (unless it's a pure Part wrapper
 *   whose first child points to the exact same file).
 * - Promotes depth 1 entries whose labels look like chapters (so Part I ->
 *   Chapter 1, Chapter 2 books never hide their chapters!).
 * - Drops noisy deep subsections so a 10-chapter book stays 10 chapters.
 */
function selectChapterTocEntries(raw: RawTocEntry[]): RawTocEntry[] {
  const filtered: RawTocEntry[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    const next = raw[i + 1];

    // Skip empty Part/Book wrapper pointing to the exact same target as its first child.
    if (
      entry.depth === 0 &&
      next &&
      next.depth === 1 &&
      next.filePath === entry.filePath &&
      (next.fragment ?? "") === (entry.fragment ?? "")
    ) {
      continue;
    }

    const keep =
      entry.depth === 0 ||
      (entry.depth === 1 && CHAPTER_LABEL_RE.test(entry.label));
    if (!keep) continue;

    const key = `${entry.filePath}#${entry.fragment ?? ""}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    filtered.push(entry);
  }

  return filtered;
}

function findAnchorElement(doc: Document, fragment: string): Element | null {
  return (
    doc.getElementById(fragment) ??
    doc.querySelector(
      `[id="${CSS.escape(fragment)}"], [name="${CSS.escape(fragment)}"]`,
    )
  );
}

/**
 * Slices a single XHTML spine document into multiple segments when several TOC
 * entries point to `#anchors` inside the same file.
 */
function sliceHtmlByAnchors(
  rawHtml: string,
  tocEntriesForFile: RawTocEntry[],
): Array<{
  title: string | null;
  html: string;
  plainText: string;
  inferredTitle?: string;
}> {
  const anchored = tocEntriesForFile.filter((e) => Boolean(e.fragment));
  if (anchored.length === 0) {
    // Whole file belongs to the single TOC entry (if any) without fragment splitting.
    const sanitized = sanitizeChapterHtml(rawHtml);
    return [
      {
        title: tocEntriesForFile[0]?.label ?? null,
        html: sanitized.html,
        plainText: sanitized.plainText,
        inferredTitle: sanitized.inferredTitle,
      },
    ];
  }

  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  const resolved = anchored
    .map((entry) => ({
      entry,
      el: findAnchorElement(doc, entry.fragment!),
    }))
    .filter(
      (item): item is { entry: RawTocEntry; el: Element } => item.el !== null,
    );

  // Deduplicate anchors resolving to the exact same DOM node & sort in document order.
  const uniqueResolved: Array<{ entry: RawTocEntry; el: Element }> = [];
  for (const item of resolved) {
    if (!uniqueResolved.some((u) => u.el === item.el)) {
      uniqueResolved.push(item);
    }
  }
  uniqueResolved.sort((a, b) => {
    const pos = a.el.compareDocumentPosition(b.el);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });

  // If fewer than 1 anchor matched or only 1 anchor at the very top, keep whole file.
  if (uniqueResolved.length === 0) {
    const sanitized = sanitizeChapterHtml(rawHtml);
    return [
      {
        title: tocEntriesForFile[0]?.label ?? null,
        html: sanitized.html,
        plainText: sanitized.plainText,
        inferredTitle: sanitized.inferredTitle,
      },
    ];
  }

  const out: Array<{
    title: string | null;
    html: string;
    plainText: string;
    inferredTitle?: string;
  }> = [];

  const serializeRange = (range: Range): string => {
    const wrapper = doc.createElement("div");
    wrapper.appendChild(range.cloneContents());
    return wrapper.innerHTML;
  };

  // Optional content before the very first anchor (merge onto previous chapter).
  const firstAnchor = uniqueResolved[0].el;
  const preRange = doc.createRange();
  preRange.setStart(doc.body, 0);
  preRange.setEndBefore(firstAnchor);
  const preSan = sanitizeChapterHtml(serializeRange(preRange));
  if (preSan.plainText.length > 0) {
    // If there's a fragment-less TOC entry for this file, title the prefix with it.
    const unanchoredTitle =
      tocEntriesForFile.find((e) => !e.fragment)?.label ?? null;
    out.push({
      title: unanchoredTitle,
      html: preSan.html,
      plainText: preSan.plainText,
      inferredTitle: preSan.inferredTitle,
    });
  }

  for (let i = 0; i < uniqueResolved.length; i++) {
    const cur = uniqueResolved[i];
    const next = uniqueResolved[i + 1];
    const range = doc.createRange();
    range.setStartBefore(cur.el);
    if (next) {
      range.setEndBefore(next.el);
    } else {
      range.setEnd(doc.body, doc.body.childNodes.length);
    }
    const san = sanitizeChapterHtml(serializeRange(range));
    out.push({
      title: cur.entry.label,
      html: san.html,
      plainText: san.plainText,
      inferredTitle: san.inferredTitle,
    });
  }

  return out;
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

  // Extract hierarchical chapter-level Table of Contents (preserving #anchors
  // and depth so split spine files merge cleanly into the book's REAL chapters).
  let ncxToc: RawTocEntry[] = [];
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
      ncxToc = parseNcxToc(ncxXml, ncxPath);
    }
  }

  let navToc: RawTocEntry[] = [];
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
      navToc = parseNavToc(navDoc, navPath);
    }
  }

  const chosenRawToc =
    navToc.length >= ncxToc.length && navToc.length > 0 ? navToc : ncxToc;
  const chapterToc = selectChapterTocEntries(chosenRawToc);

  // Group selected TOC entries by their resolved spine file path.
  const tocByFile = new Map<string, RawTocEntry[]>();
  for (const entry of chapterToc) {
    const list = tocByFile.get(entry.filePath) ?? [];
    list.push(entry);
    tocByFile.set(entry.filePath, list);
  }

  // Walk spine in exact reading order, merging consecutive continuation spine
  // files (e.g. Calibre `split_000`, `split_001`) into their real chapter!
  const spineIds = Array.from(opfXml.querySelectorAll("spine > itemref"))
    .map((el) => el.getAttribute("idref"))
    .filter((id): id is string => Boolean(id));

  type Bucket = {
    title: string;
    htmlParts: string[];
    textParts: string[];
    hasExplicitTocTitle: boolean;
  };
  const buckets: Bucket[] = [];
  const hasUsableToc = chapterToc.length > 0;

  for (const idref of spineIds) {
    const item = manifest.get(idref);
    if (!item) continue;
    // Skip EPUB3 navigation document if listed in spine.
    if (item.properties.split(/\s+/).includes("nav")) continue;

    const fullPath = resolveRelativePath(opfPath, item.href);
    const entry = zip.file(fullPath);
    if (!entry) continue;

    const raw = await entry.async("string");
    const fileToc = tocByFile.get(fullPath) ?? [];

    if (hasUsableToc) {
      const slices = sliceHtmlByAnchors(raw, fileToc);
      for (const slice of slices) {
        if (slice.title) {
          // A real TOC boundary starts a new chapter bucket — even if the
          // header file is short (< 15 chars), subsequent split files merge in!
          buckets.push({
            title: slice.title,
            htmlParts: slice.html ? [slice.html] : [],
            textParts: slice.plainText ? [slice.plainText] : [],
            hasExplicitTocTitle: true,
          });
        } else if (buckets.length > 0) {
          // Continuation spine file (not listed in TOC): merge into active chapter.
          if (slice.html)
            buckets[buckets.length - 1].htmlParts.push(slice.html);
          if (slice.plainText) {
            buckets[buckets.length - 1].textParts.push(slice.plainText);
          }
        } else if (slice.plainText.length >= 25) {
          // Front matter appearing before the first TOC entry.
          buckets.push({
            title: slice.inferredTitle || "Front matter",
            htmlParts: slice.html ? [slice.html] : [],
            textParts: [slice.plainText],
            hasExplicitTocTitle: false,
          });
        }
      }
    } else {
      // Fallback when an EPUB has no TOC at all: each non-empty spine file is a section.
      const { html, plainText, inferredTitle } = sanitizeChapterHtml(raw);
      if (!plainText || plainText.length < 15) continue;
      buckets.push({
        title: inferredTitle || `Chapter ${buckets.length + 1}`,
        htmlParts: [html],
        textParts: [plainText],
        hasExplicitTocTitle: false,
      });
    }
  }

  const chapters: ParsedBookChapter[] = [];
  let totalChars = 0;

  for (const bucket of buckets) {
    const mergedText = bucket.textParts.join(" ").replace(/\s+/g, " ").trim();
    if (!mergedText || mergedText.length < 10) continue;

    const mergedHtml = bucket.htmlParts.join("\n");
    const cleanedHtml = cleanChapterHtml(mergedHtml, bucket.title);
    const chunks = splitLargeHtmlChapter(bucket.title, cleanedHtml, mergedText);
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
    } else if (bufChars + block.length > MAX_PLAIN_BOOK_CHAPTER_CHARS) {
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
