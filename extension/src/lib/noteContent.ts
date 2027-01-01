type LexicalNodeLike = {
  type?: string;
  version?: number;
  text?: string;
  format?: number | string;
  tag?: string;
  url?: string;
  target?: string;
  rel?: string;
  listType?: string;
  checked?: boolean;
  open?: boolean;
  src?: string;
  altText?: string;
  width?: number;
  storageId?: string;
  children?: LexicalNodeLike[];
  [key: string]: unknown;
};

const FORMAT_BOLD = 1;
const FORMAT_ITALIC = 2;
const FORMAT_STRIKETHROUGH = 4;
const FORMAT_UNDERLINE = 8;
const FORMAT_CODE = 16;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}

function safeHref(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("#")
  ) {
    return trimmed;
  }
  return null;
}

function safeImgSrc(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // Reject data:image/ in serialized saves so base64 images cannot blow Convex's 1 MiB doc limit.
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return null;
}

const SUPPORTED_BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "quote",
  "code",
  "list",
  "collapsible-container",
  "table",
  "horizontalrule",
  "image",
]);

/** Detect rich Lexical notes that would lose metadata if round-tripped through contentEditable HTML. */
export function hasLossyLexicalContent(
  source: string | null | undefined,
): boolean {
  if (!source) return false;
  try {
    const parsed = JSON.parse(source) as { root?: LexicalNodeLike };
    const visit = (node: LexicalNodeLike): boolean => {
      const t = node.type ?? "";
      if (
        t &&
        ![
          "root",
          "text",
          "linebreak",
          "link",
          "autolink",
          "listitem",
          "collapsible-title",
          "collapsible-content",
          "tablerow",
          "tablecell",
        ].includes(t) &&
        !SUPPORTED_BLOCK_TYPES.has(t)
      ) {
        return true;
      }
      if (
        t === "text" &&
        typeof node.format === "number" &&
        node.format & (32 | 64 | 128)
      ) {
        return true; // sub/sup/highlight
      }
      if (
        t === "tablecell" &&
        ((Number(node.colSpan) || 1) > 1 ||
          (Number(node.rowSpan) || 1) > 1 ||
          Boolean(node.backgroundColor))
      ) {
        return true;
      }
      if (t === "table") return true; // tables have rich multi-block/merged cells
      if (Array.isArray(node.children)) {
        return node.children.some(visit);
      }
      return false;
    };
    return parsed.root ? visit(parsed.root) : false;
  } catch {
    return false;
  }
}

export function previewFromNoteContent(
  source: string | null | undefined,
  maxBlocks = 3,
): string {
  if (!source) return "";
  try {
    const parsed = JSON.parse(source) as {
      root?: LexicalNodeLike;
      elements?: unknown;
    };
    if (Array.isArray(parsed.elements)) return "Whiteboard";
    const children = parsed.root?.children ?? [];
    const parts: string[] = [];
    for (const block of children) {
      const text = textOf(block).trim();
      if (text) parts.push(text);
      if (parts.length >= maxBlocks) break;
    }
    return parts.join(" · ");
  } catch {
    return source.trim().slice(0, 300);
  }
}

function textOf(node: LexicalNodeLike): string {
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.children)) return "";
  return node.children.map(textOf).join("");
}

function renderInline(node: LexicalNodeLike): string {
  const type = node.type;
  if (type === "linebreak") return "<br>";
  if (type === "image") {
    const src = safeImgSrc(node.src);
    if (!src) return "";
    const alt = escapeAttr(node.altText ?? "Image");
    const widthAttr =
      typeof node.width === "number" && node.width > 0
        ? ` data-width="${Math.round(node.width)}"`
        : "";
    const storageAttr = node.storageId
      ? ` data-storage-id="${escapeAttr(node.storageId)}"`
      : "";
    return `<img src="${escapeAttr(src)}" alt="${alt}"${widthAttr}${storageAttr} />`;
  }
  if (type === "link" || type === "autolink") {
    const href = safeHref(node.url);
    const inner = (node.children ?? []).map(renderInline).join("");
    if (!href) return inner;
    return `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">${inner || escapeHtml(href)}</a>`;
  }
  if (type === "text" || typeof node.text === "string") {
    let html = escapeHtml(node.text ?? "");
    const fmt = typeof node.format === "number" ? node.format : 0;
    if (fmt & FORMAT_CODE) html = `<code>${html}</code>`;
    if (fmt & FORMAT_BOLD) html = `<strong>${html}</strong>`;
    if (fmt & FORMAT_ITALIC) html = `<em>${html}</em>`;
    if (fmt & FORMAT_UNDERLINE) html = `<u>${html}</u>`;
    if (fmt & FORMAT_STRIKETHROUGH) html = `<s>${html}</s>`;
    return html;
  }
  if (Array.isArray(node.children)) {
    return node.children.map(renderInline).join("");
  }
  return "";
}

function renderListItem(item: LexicalNodeLike, isCheck: boolean): string {
  const children = item.children ?? [];
  const inlineHtml = children
    .filter((child) => child.type !== "list")
    .map(renderInline)
    .join("");
  // Keep nested lists as direct children of <li> so parseListElement preserves them.
  const nestedHtml = children
    .filter((child) => child.type === "list")
    .map(renderBlock)
    .join("");
  if (isCheck) {
    const checked = item.checked ? "true" : "false";
    const checkedAttr = item.checked ? " checked" : "";
    return `<li data-check-item="true" data-checked="${checked}"><input type="checkbox"${checkedAttr} contenteditable="false" /><span>${inlineHtml}</span>${nestedHtml}</li>`;
  }
  return `<li>${inlineHtml}${nestedHtml}</li>`;
}

function renderBlock(node: LexicalNodeLike): string {
  const type = node.type;
  const children = node.children ?? [];
  const inner = () => children.map(renderInline).join("") || "<br>";

  if (type === "heading") {
    const tag = ["h1", "h2", "h3", "h4", "h5", "h6"].includes(node.tag ?? "")
      ? node.tag!
      : "h2";
    return `<${tag}>${inner()}</${tag}>`;
  }
  if (type === "quote") {
    return `<blockquote>${inner()}</blockquote>`;
  }
  if (type === "code") {
    const codeText = children
      .map((c) => (c.type === "linebreak" ? "\n" : textOf(c)))
      .join("");
    const langAttr =
      typeof node.language === "string" && node.language.trim()
        ? ` data-language="${escapeAttr(node.language.trim())}"`
        : "";
    return `<pre${langAttr}><code>${escapeHtml(codeText)}</code></pre>`;
  }
  if (type === "list") {
    const isOrdered = node.listType === "number";
    const isCheck = node.listType === "check";
    const tag = isOrdered ? "ol" : "ul";
    const listAttr = isCheck ? ' data-list-type="check"' : "";
    const items = children
      .map((c) =>
        c.type === "listitem" ? renderListItem(c, isCheck) : renderBlock(c),
      )
      .join("");
    return `<${tag}${listAttr}>${items}</${tag}>`;
  }
  if (type === "collapsible-container") {
    const titleNode = children.find((c) => c.type === "collapsible-title");
    const contentNode = children.find((c) => c.type === "collapsible-content");
    const summaryHtml = titleNode
      ? (titleNode.children ?? []).map(renderInline).join("")
      : "Toggle";
    const bodyHtml = contentNode
      ? (contentNode.children ?? []).map(renderBlock).join("")
      : "<p><br></p>";
    const openAttr = node.open ? " open" : "";
    return `<details${openAttr}><summary>${summaryHtml || "Toggle"}</summary><div>${bodyHtml}</div></details>`;
  }
  if (type === "table") {
    const rows = children
      .filter((c) => c.type === "tablerow")
      .map((row) => {
        const cells = (row.children ?? [])
          .filter((cell) => cell.type === "tablecell")
          .map((cell) => {
            const isHeader =
              typeof cell.headerState === "number" && cell.headerState > 0;
            const cellTag = isHeader ? "th" : "td";
            const cellHtml = (cell.children ?? [])
              .map((child) =>
                child.type === "paragraph"
                  ? (child.children ?? []).map(renderInline).join("")
                  : renderBlock(child),
              )
              .join("<br>");
            return `<${cellTag}>${cellHtml || "<br>"}</${cellTag}>`;
          })
          .join("");
        return `<tr>${cells}</tr>`;
      })
      .join("");
    return `<table><tbody>${rows}</tbody></table>`;
  }
  if (type === "horizontalrule") {
    return "<hr>";
  }
  if (type === "image") {
    return `<p>${renderInline(node)}</p>`;
  }
  return `<p>${inner()}</p>`;
}

/** Converts stored Lexical JSON (or plain text) into formatted HTML for the
 *  extension's rich inline editor & reader. */
export function lexicalJsonToHtml(
  source: string | null | undefined,
): { kind: "whiteboard" } | { kind: "html"; html: string } {
  if (!source) return { kind: "html", html: "<p><br></p>" };
  try {
    const parsed = JSON.parse(source) as {
      root?: LexicalNodeLike;
      elements?: unknown;
    };
    if (Array.isArray(parsed.elements)) return { kind: "whiteboard" };
    if (parsed.root) {
      const blocks = parsed.root.children ?? [];
      if (blocks.length === 0) return { kind: "html", html: "<p><br></p>" };
      return { kind: "html", html: blocks.map(renderBlock).join("") };
    }
  } catch {
    /* plain text fallback */
  }
  const paragraphs = source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => `<p>${line ? escapeHtml(line) : "<br>"}</p>`)
    .join("");
  return { kind: "html", html: paragraphs || "<p><br></p>" };
}

// ---------------------------------------------------------------------------
// HTML -> Lexical JSON serializer (preserves headings, lists, checklists,
// bold/italic/underline/strike/code, quotes, code blocks, links, toggles,
// and images so editing in the extension never destroys rich content).
// ---------------------------------------------------------------------------

function makeTextNode(text: string, format: number): LexicalNodeLike {
  return {
    detail: 0,
    format,
    mode: "normal",
    style: "",
    text,
    type: "text",
    version: 1,
  };
}

function makeParagraph(children: LexicalNodeLike[] = []): LexicalNodeLike {
  return {
    children,
    direction: "ltr",
    format: "",
    indent: 0,
    type: "paragraph",
    version: 1,
    textFormat: 0,
    textStyle: "",
  };
}

function parseInlineNodes(parent: Node, format = 0): LexicalNodeLike[] {
  const out: LexicalNodeLike[] = [];
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const txt = child.textContent ?? "";
      if (txt.length > 0) out.push(makeTextNode(txt, format));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === "br") {
      out.push({ type: "linebreak", version: 1 });
      continue;
    }
    if (tag === "input") continue;
    if (tag === "img") {
      const src = safeImgSrc(el.getAttribute("src") ?? undefined);
      if (src) {
        const w = el.getAttribute("data-width") ?? el.getAttribute("width");
        const width =
          w && Number.isFinite(Number(w)) && Number(w) > 0
            ? Number(w)
            : undefined;
        const storageId = el.getAttribute("data-storage-id") ?? undefined;
        out.push({
          type: "image",
          version: 1,
          src,
          altText: el.getAttribute("alt") || "Image",
          ...(width !== undefined ? { width } : {}),
          ...(storageId ? { storageId } : {}),
        });
      }
      continue;
    }
    if (tag === "a") {
      const href = safeHref(el.getAttribute("href") ?? undefined);
      const inner = parseInlineNodes(el, format);
      if (href) {
        out.push({
          type: "link",
          version: 1,
          url: href,
          target: "_blank",
          rel: "noopener noreferrer",
          direction: "ltr",
          format: "",
          indent: 0,
          children: inner.length ? inner : [makeTextNode(href, format)],
        });
      } else {
        out.push(...inner);
      }
      continue;
    }

    let nextFormat = format;
    if (tag === "strong" || tag === "b") nextFormat |= FORMAT_BOLD;
    else if (tag === "em" || tag === "i") nextFormat |= FORMAT_ITALIC;
    else if (tag === "u") nextFormat |= FORMAT_UNDERLINE;
    else if (tag === "s" || tag === "strike" || tag === "del")
      nextFormat |= FORMAT_STRIKETHROUGH;
    else if (tag === "code") nextFormat |= FORMAT_CODE;

    out.push(...parseInlineNodes(el, nextFormat));
  }
  return out;
}

function trimTrailingBreak(nodes: LexicalNodeLike[]): LexicalNodeLike[] {
  if (nodes.length === 1 && nodes[0].type === "linebreak") {
    return [];
  }
  return nodes;
}

function parseListElement(el: HTMLElement): LexicalNodeLike {
  const tag = el.tagName.toLowerCase();
  const isCheck = el.getAttribute("data-list-type") === "check";
  const isOrdered = tag === "ol";
  const listType = isCheck ? "check" : isOrdered ? "number" : "bullet";
  const listTag = isOrdered ? "ol" : "ul";

  const items: LexicalNodeLike[] = [];
  let value = 1;

  for (const child of Array.from(el.children)) {
    const childTag = child.tagName.toLowerCase();
    if (childTag !== "li") continue;
    const li = child as HTMLElement;
    const checkbox = li.querySelector(
      ':scope > input[type="checkbox"]',
    ) as HTMLInputElement | null;
    const checked = isCheck
      ? Boolean(checkbox?.checked || li.getAttribute("data-checked") === "true")
      : undefined;

    const nestedLists: LexicalNodeLike[] = [];
    const inlineContainer = document.createElement("div");
    for (const node of Array.from(li.childNodes)) {
      if (
        node.nodeType === Node.ELEMENT_NODE &&
        ["ul", "ol"].includes((node as HTMLElement).tagName.toLowerCase())
      ) {
        nestedLists.push(parseListElement(node as HTMLElement));
      } else {
        inlineContainer.appendChild(node.cloneNode(true));
      }
    }

    const inlineChildren = trimTrailingBreak(parseInlineNodes(inlineContainer));
    items.push({
      children: [...inlineChildren, ...nestedLists],
      direction: "ltr",
      format: "",
      indent: 0,
      type: "listitem",
      version: 1,
      value: value++,
      ...(isCheck ? { checked } : {}),
    });
  }

  return {
    children: items,
    direction: "ltr",
    format: "",
    indent: 0,
    type: "list",
    version: 1,
    listType,
    start: 1,
    tag: listTag,
  };
}

function parseBlockElement(node: Node): LexicalNodeLike[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    if (!text.trim()) return [];
    return [makeParagraph([makeTextNode(text, 0)])];
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (["h1", "h2", "h3", "h4", "h5", "h6"].includes(tag)) {
    return [
      {
        children: trimTrailingBreak(parseInlineNodes(el)),
        direction: "ltr",
        format: "",
        indent: 0,
        type: "heading",
        version: 1,
        tag,
      },
    ];
  }
  if (tag === "blockquote") {
    return [
      {
        children: trimTrailingBreak(parseInlineNodes(el)),
        direction: "ltr",
        format: "",
        indent: 0,
        type: "quote",
        version: 1,
      },
    ];
  }
  if (tag === "pre") {
    // Convert <br> and block wrappers inserted by contentEditable Enter into real newlines.
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    clone.querySelectorAll("div, p").forEach((blk) => {
      blk.prepend("\n");
    });
    const raw = (clone.textContent ?? "").replace(/\r\n/g, "\n");
    const lines = raw.split("\n");
    const children: LexicalNodeLike[] = [];
    lines.forEach((line, i) => {
      if (i > 0) children.push({ type: "linebreak", version: 1 });
      if (line) children.push(makeTextNode(line, 0));
    });
    const lang = el.getAttribute("data-language")?.trim() || undefined;
    return [
      {
        children,
        direction: "ltr",
        format: "",
        indent: 0,
        type: "code",
        version: 1,
        ...(lang ? { language: lang } : {}),
      },
    ];
  }
  if (tag === "ul" || tag === "ol") {
    return [parseListElement(el)];
  }
  if (tag === "details") {
    const summary = el.querySelector(":scope > summary");
    const contentBlocks: LexicalNodeLike[] = [];
    for (const child of Array.from(el.children)) {
      if (child === summary) continue;
      if (child.tagName.toLowerCase() === "div") {
        for (const inner of Array.from(child.childNodes)) {
          contentBlocks.push(...parseBlockElement(inner));
        }
      } else {
        contentBlocks.push(...parseBlockElement(child));
      }
    }
    return [
      {
        type: "collapsible-container",
        version: 1,
        open: el.hasAttribute("open"),
        direction: "ltr",
        format: "",
        indent: 0,
        children: [
          {
            type: "collapsible-title",
            version: 1,
            direction: "ltr",
            format: "",
            indent: 0,
            children: summary
              ? trimTrailingBreak(parseInlineNodes(summary))
              : [makeTextNode("Toggle", 0)],
          },
          {
            type: "collapsible-content",
            version: 1,
            direction: "ltr",
            format: "",
            indent: 0,
            children: contentBlocks.length ? contentBlocks : [makeParagraph()],
          },
        ],
      },
    ];
  }
  if (tag === "table") {
    const rows: LexicalNodeLike[] = [];
    const trEls = Array.from(el.querySelectorAll("tr"));
    for (const tr of trEls) {
      const cells: LexicalNodeLike[] = [];
      for (const cell of Array.from(tr.children)) {
        const cTag = cell.tagName.toLowerCase();
        if (cTag !== "th" && cTag !== "td") continue;
        const isHeader = cTag === "th";
        cells.push({
          type: "tablecell",
          version: 1,
          direction: "ltr",
          format: "",
          indent: 0,
          backgroundColor: null,
          colSpan: 1,
          headerState: isHeader ? 1 : 0,
          rowSpan: 1,
          children: [makeParagraph(trimTrailingBreak(parseInlineNodes(cell)))],
        });
      }
      if (cells.length > 0) {
        rows.push({
          type: "tablerow",
          version: 1,
          direction: "ltr",
          format: "",
          indent: 0,
          children: cells,
        });
      }
    }
    return rows.length > 0
      ? [
          {
            type: "table",
            version: 1,
            direction: "ltr",
            format: "",
            indent: 0,
            children: rows,
          },
        ]
      : [];
  }
  if (tag === "hr") {
    return [{ type: "horizontalrule", version: 1 }];
  }
  if (tag === "p" || tag === "div") {
    // Check if div contains block elements
    const hasBlockChild = Array.from(el.children).some((c) =>
      [
        "p",
        "div",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "ul",
        "ol",
        "blockquote",
        "pre",
        "details",
        "table",
        "hr",
      ].includes(c.tagName.toLowerCase()),
    );
    if (hasBlockChild) {
      const out: LexicalNodeLike[] = [];
      for (const child of Array.from(el.childNodes)) {
        out.push(...parseBlockElement(child));
      }
      return out;
    }
    return [makeParagraph(trimTrailingBreak(parseInlineNodes(el)))];
  }

  return [makeParagraph(trimTrailingBreak(parseInlineNodes(el)))];
}

export function htmlToLexicalJson(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const blocks: LexicalNodeLike[] = [];
  for (const child of Array.from(doc.body.childNodes)) {
    blocks.push(...parseBlockElement(child));
  }
  return JSON.stringify({
    root: {
      children: blocks.length ? blocks : [makeParagraph()],
      direction: "ltr",
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });
}

/** Wraps plain text into a valid Lexical serialized editor state so notes
 *  created from the extension open seamlessly in the web rich-text editor. */
export function buildLexicalContentFromText(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const children = lines.map((line) =>
    makeParagraph(line ? [makeTextNode(line, 0)] : []),
  );
  return JSON.stringify({
    root: {
      children,
      direction: "ltr",
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });
}

export function formatNoteTime(ts: number): string {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return `${Math.floor(d / 7)}w`;
}
