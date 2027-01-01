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

function normalizeEpubPath(path: string): string {
  const cleaned = path.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts: string[] = [];
  for (const part of cleaned.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function resolveRelativePath(baseFile: string, href: string): string {
  const cleanHref = href.split("#")[0]?.split("?")[0] ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(cleanHref);
  } catch {
    decoded = cleanHref;
  }
  const normBase = normalizeEpubPath(baseFile);
  const baseDir = normBase.split("/").slice(0, -1);
  const joined =
    decoded.startsWith("/") || decoded.startsWith("\\")
      ? decoded
      : [...baseDir, decoded].join("/");
  return normalizeEpubPath(joined);
}

const NAMED_XML_ENTITIES: Record<string, string> = {
  nbsp: "&#160;",
  rsquo: "&#8217;",
  lsquo: "&#8216;",
  rdquo: "&#8221;",
  ldquo: "&#8220;",
  mdash: "&#8212;",
  ndash: "&#8211;",
  hellip: "&#8230;",
  copy: "&#169;",
  reg: "&#174;",
  trade: "&#8482;",
  deg: "&#176;",
  middot: "&#183;",
  bull: "&#8226;",
  times: "&#215;",
  divide: "&#247;",
  frac12: "&#189;",
  frac14: "&#188;",
  frac34: "&#190;",
  eacute: "&#233;",
  egrave: "&#232;",
  aacute: "&#225;",
  agrave: "&#224;",
  oacute: "&#243;",
  uacute: "&#250;",
  uuml: "&#252;",
  ouml: "&#246;",
  auml: "&#228;",
  ntilde: "&#241;",
  ccedil: "&#231;",
  szlig: "&#223;",
  aelig: "&#230;",
  oelig: "&#339;",
};

function parseXmlSafe(raw: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(raw, "application/xml");
  if (!doc.querySelector("parsererror")) return doc;

  // Retry after replacing common HTML named entities that break strict XML parsers.
  const patched = raw.replace(
    /&([a-zA-Z0-9]+);/g,
    (full, name: string) => NAMED_XML_ENTITIES[name] ?? full,
  );
  const retry = parser.parseFromString(patched, "application/xml");
  if (!retry.querySelector("parsererror")) return retry;

  // Final forgiving fallback (preserves elements so TOC extraction still succeeds).
  return parser.parseFromString(patched, "text/html");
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

const BLOCK_TAGS = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "UL",
  "OL",
  "LI",
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TH",
  "TD",
  "PRE",
  "HR",
  "DIV",
  "SECTION",
]);

const LIST_LIKE_CHAPTER_RE =
  /(?:contents|books\s+cited|bibliography|references|further\s+reading|index|acclaim|credits|acknowledg(?:e)?ments?)/i;

function unwrapElement(el: Element): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
}

function hasKeepableVoidOrTable(el: Element): boolean {
  return Boolean(el.querySelector("hr, table, img"));
}

function convertBlockquoteToIndented(bq: Element, doc: Document): void {
  const parent = bq.parentNode;
  if (!parent) return;
  const blockChildren = Array.from(bq.children).filter((c) =>
    /^(?:P|DIV|H[1-6])$/.test(c.tagName.toUpperCase()),
  );
  if (blockChildren.length > 0 && bq.children.length === blockChildren.length) {
    for (const child of blockChildren) {
      const p = doc.createElement("p");
      p.className = "book-indented";
      while (child.firstChild) p.appendChild(child.firstChild);
      parent.insertBefore(p, bq);
    }
    parent.removeChild(bq);
    return;
  }
  const p = doc.createElement("p");
  p.className = "book-indented";
  while (bq.firstChild) p.appendChild(bq.firstChild);
  parent.insertBefore(p, bq);
  parent.removeChild(bq);
}

function isShortNonSentenceHeading(text: string): boolean {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed || trimmed.length > 100) return false;
  // Real prose sentences end with terminal punctuation; TOC entries like
  // "Polytheism" or "The poverty of agnosticism" do not.
  return !/[.!?…]["'”’)\]]*$/.test(trimmed);
}

/**
 * Normalizes messy EPUB HTML (especially Calibre/Kindle conversions that use
 * nested `<blockquote><blockquote><blockquote>` for indentation, empty
 * `<div></div>` spacers, and `<span ><p>...</p></span>` wrappers).
 */
function normalizeChapterDom(
  root: Element,
  doc: Document,
  chapterTitle = "",
): void {
  // 1. Unwrap non-http(s) anchors so EPUB headings/TOC items never render as orange links.
  for (const a of Array.from(root.querySelectorAll("a"))) {
    const href = a.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) {
      unwrapElement(a);
    }
  }

  // 2. Unwrap attribute-less <span> wrappers (bottom-up) so invalid
  // <span><p>...</p></span> nesting and redundant span chains disappear cleanly.
  const spans = Array.from(root.querySelectorAll("span")).reverse();
  for (const span of spans) {
    if (span.attributes.length === 0) {
      unwrapElement(span);
    }
  }

  // 3. Flatten ALL nested <blockquote> elements (bottom-up) while recording the
  // original nesting depth on the outermost <blockquote>.
  const depthMap = new Map<Element, number>();
  const allBlockquotes = Array.from(
    root.querySelectorAll("blockquote"),
  ).reverse();
  for (const bq of allBlockquotes) {
    let depth = 1;
    let cursor = bq.parentElement;
    let outermost: Element | null = null;
    while (cursor && cursor !== root) {
      if (cursor.tagName.toUpperCase() === "BLOCKQUOTE") {
        depth += 1;
        outermost = cursor;
      }
      cursor = cursor.parentElement;
    }
    if (outermost) {
      depthMap.set(outermost, Math.max(depthMap.get(outermost) ?? 1, depth));
      unwrapElement(bq);
    } else if (!depthMap.has(bq)) {
      depthMap.set(bq, 1);
    }
  }

  // 4. Remove empty structural junk nodes (<div></div>, <p></p>, etc.) bottom-up.
  const removable = Array.from(
    root.querySelectorAll("div, section, p, blockquote"),
  ).reverse();
  for (const el of removable) {
    const text = (el.textContent ?? "").replace(/\u00a0/g, " ").trim();
    if (!text && !hasKeepableVoidOrTable(el)) {
      el.remove();
    }
  }

  // 5. Unwrap wrapper-only <div>/<section> containers and convert leaf <div>s
  // that hold direct text (no block children) into semantic <p> paragraphs.
  const wrappers = Array.from(root.querySelectorAll("div, section")).reverse();
  for (const el of wrappers) {
    if (!el.isConnected) continue;
    const hasBlockChild = Array.from(el.children).some((c) =>
      BLOCK_TAGS.has(c.tagName.toUpperCase()),
    );
    const hasDirectText = Array.from(el.childNodes).some(
      (n) =>
        n.nodeType === Node.TEXT_NODE &&
        (n.textContent ?? "").replace(/\u00a0/g, " ").trim().length > 0,
    );
    if (hasBlockChild && !hasDirectText) {
      unwrapElement(el);
    } else if (
      !hasBlockChild &&
      !el.closest("td, th, li, p, h1, h2, h3, h4, h5, h6")
    ) {
      const p = doc.createElement("p");
      while (el.firstChild) p.appendChild(el.firstChild);
      el.parentNode?.replaceChild(p, el);
    }
  }

  // 6. Convert indentation-only <blockquote>s (Calibre TOC sub-entries,
  // bibliography lists, short heading indents) into clean indented paragraphs
  // instead of giant orange quote bars.
  const isListLikeChapter = LIST_LIKE_CHAPTER_RE.test(chapterTitle);
  const topBlockquotes = Array.from(root.querySelectorAll("blockquote"));

  // First detect consecutive runs of >= 3 nested-origin short blockquotes
  // (e.g. bibliography entries or TOC lists).
  const indentSet = new Set<Element>();
  let run: Element[] = [];
  const flushRun = () => {
    if (run.length >= 3) {
      for (const bq of run) indentSet.add(bq);
    }
    run = [];
  };

  for (const bq of topBlockquotes) {
    const origDepth = depthMap.get(bq) ?? 1;
    const text = (bq.textContent ?? "").replace(/\s+/g, " ").trim();

    if (origDepth >= 2 && isShortNonSentenceHeading(text)) {
      indentSet.add(bq);
    } else if (isListLikeChapter && origDepth >= 2 && text.length <= 360) {
      indentSet.add(bq);
    }

    const isShortNested = origDepth >= 2 && text.length <= 300;
    if (isShortNested) {
      const prevEl = bq.previousElementSibling;
      if (run.length > 0 && prevEl === run[run.length - 1]) {
        run.push(bq);
      } else {
        flushRun();
        run = [bq];
      }
    } else {
      flushRun();
    }
  }
  flushRun();

  for (const bq of indentSet) {
    if (bq.isConnected) {
      convertBlockquoteToIndented(bq, doc);
    }
  }

  root.normalize();
}

/**
 * Cleans chapter HTML for display in the reader (also works on already-stored
 * books): normalizes messy EPUB markup (nested blockquotes, empty divs, bare
 * spans, decorative internal anchors) and removes leading heading blocks that
 * duplicate the displayed chapter title or number.
 */
export function cleanChapterHtml(
  rawHtml: string,
  chapterTitle: string,
): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return rawHtml;

  normalizeChapterDom(root, doc, chapterTitle);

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

  const textParts: string[] = [];
  const walker = outDoc.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let textNode: Node | null;
  let prevBlock: Element | null = null;
  while ((textNode = walker.nextNode())) {
    const val = textNode.textContent ?? "";
    if (!val.trim()) continue;
    const block =
      textNode.parentElement?.closest(
        "h1, h2, h3, h4, h5, h6, p, blockquote, li, td, th, div",
      ) ?? container;
    if (prevBlock && block !== prevBlock) textParts.push(" ");
    textParts.push(val);
    prevBlock = block;
  }
  const plainText = textParts
    .join("")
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

const PART_DIVIDER_RE = /^(?:part|book|volume|section)\b/i;
const FRONT_BACK_RE =
  /^(?:preface|foreword|introduction|prologue|epilogue|afterword|appendix|appendices|conclusion|acknowledg(?:e)?ments?|bibliography|further\s+reading|references|notes|endnotes|glossary|index)\b/i;
const NUMBERED_CHAPTER_RE =
  /^(?:chapter\s+(\d+|[ivxlcdm]+)\b|ch\.?\s*(\d+)\b|(\d+)\s*[.:—–-]\s+\S+|(\d+)\s+[A-Z]\S+|([IVXLCDM]+)\s*[.:—–-]\s+\S+)/i;

function romanToInt(roman: string): number {
  const map: Record<string, number> = {
    i: 1,
    v: 5,
    x: 10,
    l: 50,
    c: 100,
    d: 500,
    m: 1000,
  };
  let total = 0;
  let prev = 0;
  const s = roman.toLowerCase();
  for (let i = s.length - 1; i >= 0; i--) {
    const val = map[s[i]] ?? 0;
    if (val < prev) total -= val;
    else {
      total += val;
      prev = val;
    }
  }
  return total;
}

function extractChapterNumber(label: string): number | null {
  const trimmed = label.trim();
  // Never treat decimal subsection numbers (e.g. "1.2 Deserved respect") as chapters.
  if (/^\d+\.\d/.test(trimmed)) return null;
  const m = trimmed.match(NUMBERED_CHAPTER_RE);
  if (!m) return null;
  const token = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5];
  if (!token) return null;
  if (/^\d+$/.test(token)) {
    const num = Number(token);
    return num >= 1 && num <= 100 ? num : null;
  }
  // Avoid matching words like "I am..." or "Mix..." as Roman numerals.
  if (m[5] && token !== token.toUpperCase()) return null;
  const n = romanToInt(token);
  return n > 0 && n <= 100 ? n : null;
}

function parseNcxToc(ncxXml: Document, ncxPath: string): RawTocEntry[] {
  const entries: RawTocEntry[] = [];

  const walk = (parent: Element, depth: number) => {
    for (const child of Array.from(parent.children)) {
      if (child.localName.toLowerCase() !== "navpoint") continue;
      const labelEl = Array.from(child.children).find(
        (c) => c.localName.toLowerCase() === "navlabel",
      );
      const textEl = labelEl
        ? Array.from(labelEl.children).find(
            (c) => c.localName.toLowerCase() === "text",
          )
        : null;
      const contentEl = Array.from(child.children).find(
        (c) => c.localName.toLowerCase() === "content",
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

  const navMap =
    Array.from(ncxXml.getElementsByTagName("*")).find(
      (c) => c.localName.toLowerCase() === "navmap",
    ) ?? null;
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
    ) ??
    navs.find(
      (n) =>
        !n.getAttribute("epub:type")?.split(/\s+/).includes("landmarks") &&
        !n.getAttribute("epub:type")?.split(/\s+/).includes("page-list"),
    );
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
 * Extracts a TOC from an in-book HTML "Contents" page when one exists.
 * Many retail/Calibre EPUBs have a cleaner human-curated HTML Contents page
 * than their bloated auto-generated NCX.
 */
function parseHtmlContentsPage(
  rawHtml: string,
  pagePath: string,
  validSpineFilesLower: Set<string>,
): RawTocEntry[] {
  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  const titleText =
    doc.querySelector("h1, h2, h3, title")?.textContent?.trim() ?? "";
  const isContentsPage =
    /^(?:table\s+of\s+)?contents$/i.test(titleText) ||
    /toc|contents/i.test(pagePath.split("/").pop() ?? "");
  if (!isContentsPage) return [];

  const entries: RawTocEntry[] = [];
  const seen = new Set<string>();
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href") ?? "";
    if (!href || /^(?:https?:|mailto:|#)/i.test(href)) continue;
    const label = a.textContent?.replace(/\s+/g, " ").trim() ?? "";
    if (!label || label.length > 140) continue;
    const { filePath, fragment } = splitHref(pagePath, href);
    if (!validSpineFilesLower.has(filePath.toLowerCase())) continue;
    const key = `${filePath.toLowerCase()}#${fragment ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ label, filePath, fragment, depth: 0 });
  }
  return entries.length >= 4 ? entries : [];
}

function dedupeTocEntries(entries: RawTocEntry[]): RawTocEntry[] {
  const out: RawTocEntry[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const key = `${e.filePath.toLowerCase()}#${e.fragment ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/**
 * Selects real chapter-level TOC entries from nested, flat, Part->Chapter, or
 * subsection-bloated EPUB tables of contents.
 */
function selectChapterTocEntries(raw: RawTocEntry[]): RawTocEntry[] {
  if (raw.length === 0) return [];
  const hasHierarchy = raw.some((e) => e.depth > 0);

  if (hasHierarchy) {
    const filtered: RawTocEntry[] = [];
    for (let i = 0; i < raw.length; i++) {
      const entry = raw[i];
      if (entry.depth !== 0) continue;

      const children: RawTocEntry[] = [];
      for (let j = i + 1; j < raw.length && raw[j].depth > 0; j++) {
        if (raw[j].depth === 1) children.push(raw[j]);
      }

      const firstChild = children[0];
      const sameTargetAsFirstChild =
        Boolean(firstChild) &&
        firstChild.filePath.toLowerCase() === entry.filePath.toLowerCase() &&
        (firstChild.fragment ?? "") === (entry.fragment ?? "");
      const isPartWrapper =
        PART_DIVIDER_RE.test(entry.label) &&
        children.filter((c) => extractChapterNumber(c.label) !== null).length >=
          1;

      if (isPartWrapper || sameTargetAsFirstChild) {
        filtered.push(...children);
      } else {
        filtered.push(entry);
      }
    }
    return dedupeTocEntries(filtered);
  }

  // Flat TOC (all depth === 0). If reasonably sized, keep it as-is.
  const deduped = dedupeTocEntries(raw);
  if (deduped.length <= 28) return deduped;

  // Step 0: In Calibre/Kindle-converted EPUBs (e.g. flat NCX with `#filepos`
  // anchors), real chapters link directly to whole files (no `#fragment`),
  // while subsections point to `#anchors` on continuation split files.
  // When both exist and fragments dominate, keeping only the unfragmented
  // entries restores the exact real chapters and merges every subsection back in!
  const unfragmented = deduped.filter((e) => !e.fragment);
  const fragmentedCount = deduped.length - unfragmented.length;
  if (
    unfragmented.length >= 4 &&
    unfragmented.length <= 35 &&
    fragmentedCount >= unfragmented.length
  ) {
    return unfragmented;
  }

  // Step 1: Collapse multiple `#anchor` subsection entries inside the same file
  // into 1 chapter entry per unique file (using the first entry's label).
  const byFile: RawTocEntry[] = [];
  const seenFiles = new Set<string>();
  for (const e of deduped) {
    const fKey = e.filePath.toLowerCase();
    if (seenFiles.has(fKey)) continue;
    seenFiles.add(fKey);
    byFile.push(e);
  }
  if (byFile.length >= 4 && byFile.length <= 28) {
    return byFile;
  }

  // Step 2: Still bloated (> 28 files). Look for a clean sequential chapter
  // sequence (e.g. 1..10 or Chapter 1..Chapter 10) + real front/back matter.
  const numbered = byFile
    .map((e) => ({ entry: e, num: extractChapterNumber(e.label) }))
    .filter(
      (x): x is { entry: RawTocEntry; num: number } =>
        x.num !== null && x.num >= 1 && x.num <= 60,
    );

  const uniqueNums = Array.from(new Set(numbered.map((x) => x.num))).sort(
    (a, b) => a - b,
  );
  if (uniqueNums.length >= 3 && uniqueNums[0] <= 2) {
    const keptNums = new Set<number>();
    const chapterCandidates = byFile.filter((e) => {
      const n = extractChapterNumber(e.label);
      if (n !== null && !keptNums.has(n)) {
        keptNums.add(n);
        return true;
      }
      return FRONT_BACK_RE.test(e.label);
    });
    if (chapterCandidates.length >= 3 && chapterCandidates.length <= 30) {
      return chapterCandidates;
    }
  }

  return byFile;
}

/**
 * Picks the cleanest chapter-level TOC across NCX, EPUB3 Nav, and any in-book
 * HTML Contents page (avoiding bloated 60–100+ item subsection TOCs when a
 * cleaner chapter-level source exists).
 */
function pickBestToc(
  candidates: Array<{ source: string; entries: RawTocEntry[] }>,
): { source: string; entries: RawTocEntry[] } {
  const nonEmpty = candidates
    .map((c) => ({
      source: c.source,
      entries: selectChapterTocEntries(c.entries),
    }))
    .filter((c) => c.entries.length > 0);
  if (nonEmpty.length === 0) return { source: "none", entries: [] };

  const score = (entries: RawTocEntry[]): number => {
    const n = entries.length;
    let s = 0;
    if (n >= 4 && n <= 35) s += 100;
    else if (n >= 2 && n <= 50) s += 40;
    else s -= Math.min(80, Math.abs(n - 15));

    const numberedCount = entries.filter(
      (e) => extractChapterNumber(e.label) !== null,
    ).length;
    if (numberedCount >= 3) s += 30;
    return s;
  };

  nonEmpty.sort((a, b) => score(b.entries) - score(a.entries));
  return nonEmpty[0];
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

export async function parseEpub(file: File): Promise<ParsedBook> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());

  // Case-insensitive ZIP path index so case mismatches between OPF/NCX/HTML never drop chapters.
  const zipByLower = new Map<string, JSZip.JSZipObject>();
  zip.forEach((relativePath, zipObj) => {
    if (!zipObj.dir) {
      zipByLower.set(normalizeEpubPath(relativePath).toLowerCase(), zipObj);
    }
  });
  const getZipFile = (path: string): JSZip.JSZipObject | null => {
    const norm = normalizeEpubPath(path);
    return zip.file(norm) ?? zipByLower.get(norm.toLowerCase()) ?? null;
  };

  const containerFile = getZipFile("META-INF/container.xml");
  if (!containerFile) {
    throw new Error("Invalid EPUB file (missing META-INF/container.xml).");
  }

  const containerXml = parseXmlSafe(await containerFile.async("string"));
  const rootfileEl = containerXml.querySelector("rootfile");
  const opfPath = rootfileEl?.getAttribute("full-path");
  if (!opfPath) {
    throw new Error("Invalid EPUB file (missing package path).");
  }

  const opfFile = getZipFile(opfPath);
  if (!opfFile) {
    throw new Error("Invalid EPUB file (missing content.opf).");
  }

  const opfXml = parseXmlSafe(await opfFile.async("string"));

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

  // Spine items in exact reading order.
  const spineEl = opfXml.querySelector("spine");
  const spineIds = Array.from(opfXml.querySelectorAll("spine > itemref"))
    .map((el) => el.getAttribute("idref"))
    .filter((id): id is string => Boolean(id));

  const spineItems: Array<{
    fullPath: string;
    properties: string;
    rawHtml: string;
  }> = [];
  const validSpineFilesLower = new Set<string>();
  for (const idref of spineIds) {
    const item = manifest.get(idref);
    if (!item) continue;
    const fullPath = resolveRelativePath(opfPath, item.href);
    const entry = getZipFile(fullPath);
    if (!entry) continue;
    const rawHtml = await entry.async("string");
    spineItems.push({ fullPath, properties: item.properties, rawHtml });
    validSpineFilesLower.add(fullPath.toLowerCase());
  }

  // Collect ALL 3 possible TOC sources: NCX, EPUB3 Nav, and in-book HTML Contents page.
  let ncxToc: RawTocEntry[] = [];
  const spineTocId = spineEl?.getAttribute("toc");
  const ncxEntry =
    (spineTocId ? manifest.get(spineTocId) : undefined) ??
    Array.from(manifest.values()).find(
      (m) => m.mediaType === "application/x-dtbncx+xml",
    ) ??
    Array.from(manifest.values()).find((m) =>
      m.href.toLowerCase().endsWith(".ncx"),
    );
  if (ncxEntry) {
    const ncxPath = resolveRelativePath(opfPath, ncxEntry.href);
    const ncxFile = getZipFile(ncxPath);
    if (ncxFile) {
      const ncxXml = parseXmlSafe(await ncxFile.async("string"));
      ncxToc = parseNcxToc(ncxXml, ncxPath);
    }
  }

  let navToc: RawTocEntry[] = [];
  const navEntry = Array.from(manifest.values()).find((m) =>
    m.properties.split(/\s+/).includes("nav"),
  );
  if (navEntry) {
    const navPath = resolveRelativePath(opfPath, navEntry.href);
    const navFile = getZipFile(navPath);
    if (navFile) {
      const navDoc = new DOMParser().parseFromString(
        await navFile.async("string"),
        "text/html",
      );
      navToc = parseNavToc(navDoc, navPath);
    }
  }

  let htmlToc: RawTocEntry[] = [];
  for (const s of spineItems.slice(0, 12)) {
    const candidate = parseHtmlContentsPage(
      s.rawHtml,
      s.fullPath,
      validSpineFilesLower,
    );
    if (candidate.length > htmlToc.length) {
      htmlToc = candidate;
    }
  }

  const picked = pickBestToc([
    { source: "nav", entries: navToc },
    { source: "ncx", entries: ncxToc },
    { source: "html-toc", entries: htmlToc },
  ]);
  const chapterToc = picked.entries;

  // Group selected TOC entries by lowercase spine file path.
  const tocByFile = new Map<string, RawTocEntry[]>();
  for (const entry of chapterToc) {
    const key = entry.filePath.toLowerCase();
    const list = tocByFile.get(key) ?? [];
    list.push(entry);
    tocByFile.set(key, list);
  }

  type Bucket = {
    title: string;
    htmlParts: string[];
    textParts: string[];
  };
  const buckets: Bucket[] = [];
  const hasUsableToc = chapterToc.length > 0;

  for (const spineItem of spineItems) {
    // Skip EPUB3 navigation document if listed in spine.
    if (spineItem.properties.split(/\s+/).includes("nav")) continue;

    const fileToc = tocByFile.get(spineItem.fullPath.toLowerCase()) ?? [];

    if (hasUsableToc) {
      const slices = sliceHtmlByAnchors(spineItem.rawHtml, fileToc);
      for (const slice of slices) {
        if (slice.title) {
          buckets.push({
            title: slice.title,
            htmlParts: slice.html ? [slice.html] : [],
            textParts: slice.plainText ? [slice.plainText] : [],
          });
        } else if (buckets.length > 0) {
          // Continuation spine file (or subsection file): merge into active chapter.
          if (slice.html)
            buckets[buckets.length - 1].htmlParts.push(slice.html);
          if (slice.plainText) {
            buckets[buckets.length - 1].textParts.push(slice.plainText);
          }
        } else if (slice.plainText.length >= 25) {
          buckets.push({
            title: slice.inferredTitle || "Front matter",
            htmlParts: slice.html ? [slice.html] : [],
            textParts: [slice.plainText],
          });
        }
      }
    } else {
      // Fallback when an EPUB has zero TOC anywhere: group consecutive non-chapter
      // files together whenever a spine file doesn't start with a chapter heading.
      const { html, plainText, inferredTitle } = sanitizeChapterHtml(
        spineItem.rawHtml,
      );
      if (!plainText || plainText.length < 15) continue;
      const looksLikeNewChapter =
        inferredTitle &&
        (extractChapterNumber(inferredTitle) !== null ||
          FRONT_BACK_RE.test(inferredTitle));
      if (buckets.length > 0 && !looksLikeNewChapter) {
        buckets[buckets.length - 1].htmlParts.push(html);
        buckets[buckets.length - 1].textParts.push(plainText);
      } else {
        buckets.push({
          title: inferredTitle || `Chapter ${buckets.length + 1}`,
          htmlParts: [html],
          textParts: [plainText],
        });
      }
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
