import { formatClipTime, youtubeWatchUrl } from "./youtube";

type LexicalNode = {
  type?: string;
  version?: number;
  direction?: string | null;
  format?: number | string;
  indent?: number;
  text?: string;
  detail?: number;
  mode?: string;
  style?: string;
  url?: string;
  target?: string;
  rel?: string;
  title?: string | null;
  textFormat?: number;
  textStyle?: string;
  children?: LexicalNode[];
  [key: string]: unknown;
};

type LexicalRootDoc = {
  root: {
    type: "root";
    version: 1;
    direction: "ltr" | "rtl" | null;
    format: "";
    indent: 0;
    children: LexicalNode[];
  };
};

function makeTextNode(text: string, format = 0): LexicalNode {
  return {
    type: "text",
    version: 1,
    detail: 0,
    format,
    mode: "normal",
    style: "",
    text,
  };
}

function makeLinkNode(label: string, url: string): LexicalNode {
  return {
    type: "link",
    version: 1,
    direction: "ltr",
    format: "",
    indent: 0,
    url,
    target: "_blank",
    rel: "noopener noreferrer",
    title: null,
    children: [makeTextNode(label, 0)],
  };
}

function makeParagraphNode(children: LexicalNode[] = []): LexicalNode {
  return {
    type: "paragraph",
    version: 1,
    direction: "ltr",
    format: "",
    indent: 0,
    textFormat: 0,
    textStyle: "",
    children,
  };
}

function makeQuoteNode(text: string): LexicalNode {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const children: LexicalNode[] = [];
  lines.forEach((line, idx) => {
    if (idx > 0) children.push({ type: "linebreak", version: 1 });
    if (line) children.push(makeTextNode(line, 0));
  });
  return {
    type: "quote",
    version: 1,
    direction: "ltr",
    format: "",
    indent: 0,
    children: children.length ? children : [makeTextNode("")],
  };
}

function parseRootDoc(raw: string | null | undefined): LexicalRootDoc {
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as Partial<LexicalRootDoc>;
      if (parsed?.root && Array.isArray(parsed.root.children)) {
        return {
          root: {
            type: "root",
            version: 1,
            direction: parsed.root.direction ?? "ltr",
            format: "",
            indent: 0,
            children: [...parsed.root.children],
          },
        };
      }
    } catch {
      // Fall back to wrapping plain text below.
    }
    const paragraphs = raw
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((line) => makeParagraphNode(line ? [makeTextNode(line)] : []));
    return {
      root: {
        type: "root",
        version: 1,
        direction: "ltr",
        format: "",
        indent: 0,
        children: paragraphs,
      },
    };
  }
  return {
    root: {
      type: "root",
      version: 1,
      direction: "ltr",
      format: "",
      indent: 0,
      children: [],
    },
  };
}

function safeSourceUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:"
      ? u.toString()
      : null;
  } catch {
    return null;
  }
}

function stripTrailingEmptyParagraphs(children: LexicalNode[]): LexicalNode[] {
  const next = [...children];
  while (next.length > 0) {
    const tail = next[next.length - 1];
    if (
      tail?.type === "paragraph" &&
      (!Array.isArray(tail.children) || tail.children.length === 0)
    ) {
      next.pop();
    } else {
      break;
    }
  }
  return next;
}

/**
 * Losslessly appends a highlight blockquote + clickable citation (with exact
 * YouTube timestamp link when applicable) to any Lexical JSON note without
 * disturbing existing headings, tables, images, or code blocks.
 */
export function appendHighlightToLexicalJson(
  existingContent: string | null | undefined,
  item: {
    quote: string;
    note?: string;
    title?: string;
    url?: string;
    sourceType?: "web" | "youtube";
    youtubeVideoId?: string;
    clipStart?: number;
    clipEnd?: number;
  },
): string {
  const doc = parseRootDoc(existingContent);
  const children = stripTrailingEmptyParagraphs(doc.root.children);
  const cleanQuote = item.quote.trim();

  if (cleanQuote) {
    children.push(makeQuoteNode(cleanQuote));
  }

  const cleanAnnotation = item.note?.trim();
  if (cleanAnnotation) {
    children.push(
      makeParagraphNode([
        makeTextNode("Note: ", 1),
        makeTextNode(cleanAnnotation, 2),
      ]),
    );
  }

  let href = safeSourceUrl(item.url);
  let label = item.title?.trim() || href || "Source";
  if (item.sourceType === "youtube" && item.youtubeVideoId) {
    href = youtubeWatchUrl(item.youtubeVideoId, item.clipStart);
    const stamp =
      item.clipStart !== undefined
        ? item.clipEnd !== undefined
          ? ` (${formatClipTime(item.clipStart)}–${formatClipTime(item.clipEnd)})`
          : ` @ ${formatClipTime(item.clipStart)}`
        : "";
    label = `${item.title?.trim() || "YouTube"}${stamp}`;
  }

  if (href) {
    children.push(
      makeParagraphNode([makeTextNode("— ", 0), makeLinkNode(label, href)]),
    );
  }

  children.push(makeParagraphNode());
  doc.root.children = children;
  return JSON.stringify(doc);
}

/**
 * Losslessly appends a clickable link (optionally with YouTube playback time)
 * to any Lexical JSON note.
 */
export function appendPageLinkToLexicalJson(
  existingContent: string | null | undefined,
  page: {
    title?: string;
    url: string;
    currentTimeSeconds?: number;
  },
): string {
  const doc = parseRootDoc(existingContent);
  const children = stripTrailingEmptyParagraphs(doc.root.children);
  let href = safeSourceUrl(page.url) ?? page.url;
  let label = page.title?.trim() || href;

  if (
    typeof page.currentTimeSeconds === "number" &&
    page.currentTimeSeconds >= 0
  ) {
    const secs = Math.floor(page.currentTimeSeconds);
    try {
      const u = new URL(href);
      u.searchParams.set("t", String(secs));
      href = u.toString();
    } catch {
      /* ignore URL parse error */
    }
    label = `${label} @ ${formatClipTime(secs)}`;
  }

  children.push(
    makeParagraphNode([makeTextNode("Source: ", 1), makeLinkNode(label, href)]),
  );
  children.push(makeParagraphNode());
  doc.root.children = children;
  return JSON.stringify(doc);
}

/**
 * Losslessly appends plain/markdown lines (e.g. an AI summary or quick thought)
 * to any Lexical JSON note.
 */
export function appendTextBlockToLexicalJson(
  existingContent: string | null | undefined,
  rawText: string,
  headingLabel?: string,
): string {
  const doc = parseRootDoc(existingContent);
  const children = stripTrailingEmptyParagraphs(doc.root.children);
  if (headingLabel?.trim()) {
    children.push(makeParagraphNode([makeTextNode(headingLabel.trim(), 1)]));
  }
  const lines = rawText.replace(/\r\n/g, "\n").trim().split("\n");
  for (const line of lines) {
    children.push(makeParagraphNode(line ? [makeTextNode(line, 0)] : []));
  }
  children.push(makeParagraphNode());
  doc.root.children = children;
  return JSON.stringify(doc);
}

export type CompanionPromptKind =
  | "summarize"
  | "explain"
  | "takeaways"
  | "flashcards";

export function buildCompanionQuickPrompt(
  kind: CompanionPromptKind,
  opts: { isYouTube?: boolean; hasHighlights?: boolean } = {},
): string {
  const medium = opts.isYouTube ? "video / clips" : "page";
  switch (kind) {
    case "summarize":
      return opts.hasHighlights
        ? `Give me a tight, scannable summary of this ${medium}, emphasizing my saved highlights.`
        : `Give me a tight, scannable summary of this ${medium} (TL;DR + 4–6 key bullets).`;
    case "explain":
      return `Explain the main ideas of this ${medium} in plain, everyday language with a concrete analogy.`;
    case "takeaways":
      return `List the 5 sharpest takeaways and any practical action items from this ${medium}.`;
    case "flashcards":
      return `Create 3 high-value Anki flashcards (Front / Back or Cloze {{c1::...}}) from the core ideas of this ${medium}.`;
  }
}

export type MdBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "quote"; text: string }
  | { type: "code"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "p"; text: string };

/**
 * Lightweight, safe Markdown block parser for the narrow Companion AI pane.
 * Zero `dangerouslySetInnerHTML`, zero external deps.
 */
export function parseMarkdownBlocks(raw: string): MdBlock[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", text: codeLines.join("\n") });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      blocks.push({ type: "heading", level, text: headingMatch[2].trim() });
      i += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", text: quoteLines.join("\n") });
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test((lines[i] ?? "").trim())) {
        items.push((lines[i] ?? "").trim().replace(/^[-*•]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? "").trim())) {
        items.push((lines[i] ?? "").trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = (lines[i] ?? "").trim();
      if (
        !cur ||
        cur.startsWith("```") ||
        /^#{1,3}\s+/.test(cur) ||
        cur.startsWith(">") ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length) {
      blocks.push({ type: "p", text: paraLines.join(" ") });
    }
  }

  return blocks;
}

export function extractClozeTemplate(quote: string): string {
  const clean = quote.trim();
  if (!clean) return "{{c1::term}}";
  if (/\{\{c\d+::/i.test(clean)) return clean;
  // Wrap the first short key phrase or sentence ending cleanly for instant editing.
  const words = clean.split(/\s+/);
  if (words.length <= 4) {
    return `{{c1::${clean}}}`;
  }
  const head = words.slice(0, 3).join(" ");
  const rest = words.slice(3).join(" ");
  return `${head} {{c1::${rest}}}`;
}

/**
 * Returns true if the serialized Lexical note contains structured/rich nodes
 * (quotes, links, headings, lists, code, tables, images, etc.) so PinnedNoteTab
 * switches to lossless live preview + append mode instead of flattening them to
 * plain text inside a <textarea>.
 */
export function hasStructuredLexicalBlocks(
  raw: string | null | undefined,
): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = JSON.parse(raw) as { root?: LexicalNode };
    const visit = (node: LexicalNode): boolean => {
      const t = node.type ?? "";
      if (
        t &&
        t !== "root" &&
        t !== "paragraph" &&
        t !== "text" &&
        t !== "linebreak"
      ) {
        return true;
      }
      if (
        t === "text" &&
        typeof node.format === "number" &&
        node.format !== 0
      ) {
        return true;
      }
      return Array.isArray(node.children) && node.children.some(visit);
    };
    return parsed?.root ? visit(parsed.root) : false;
  } catch {
    return false;
  }
}

function inlineNodeToText(node: LexicalNode): string {
  if (node.type === "linebreak") return "\n";
  if (node.type === "text") return node.text ?? "";
  if (node.type === "link" || node.type === "autolink") {
    const inner = (node.children ?? []).map(inlineNodeToText).join("").trim();
    return inner || node.url || "";
  }
  return (node.children ?? []).map(inlineNodeToText).join("");
}

/** Extracts plain text paragraphs from simple Lexical notes (for textarea editing). */
export function lexicalToPlainText(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return "";
  try {
    const parsed = JSON.parse(raw) as { root?: LexicalNode };
    if (!parsed?.root || !Array.isArray(parsed.root.children)) return raw;
    return parsed.root.children
      .map((block) => inlineNodeToText(block))
      .join("\n");
  } catch {
    return raw;
  }
}

/** Renders any Lexical JSON note into readable Markdown for lossless Companion preview. */
export function lexicalToReadableMarkdown(
  raw: string | null | undefined,
): string {
  if (!raw || !raw.trim()) return "";
  try {
    const parsed = JSON.parse(raw) as { root?: LexicalNode };
    if (!parsed?.root || !Array.isArray(parsed.root.children)) return raw;
    const out: string[] = [];
    for (const block of parsed.root.children) {
      const text = inlineNodeToText(block).trim();
      if (!text) continue;
      if (block.type === "heading") {
        const tag = typeof block.tag === "string" ? block.tag : "h2";
        const hashes = tag === "h1" ? "#" : tag === "h3" ? "###" : "##";
        out.push(`${hashes} ${text}`);
      } else if (block.type === "quote") {
        out.push(
          text
            .split("\n")
            .map((l) => `> ${l}`)
            .join("\n"),
        );
      } else if (block.type === "code") {
        out.push(`\`\`\`\n${text}\n\`\`\``);
      } else if (block.type === "list" && Array.isArray(block.children)) {
        const ordered = block.listType === "number";
        const lines = block.children
          .map((item, i) => {
            const itemText = inlineNodeToText(item).trim();
            if (!itemText) return "";
            return ordered ? `${i + 1}. ${itemText}` : `- ${itemText}`;
          })
          .filter(Boolean);
        if (lines.length) out.push(lines.join("\n"));
      } else if (block.type === "image") {
        out.push("*(embedded image)*");
      } else if (block.type === "table") {
        out.push("*(embedded table — open full editor to view)*");
      } else {
        out.push(text);
      }
    }
    return out.join("\n\n");
  } catch {
    return raw;
  }
}
