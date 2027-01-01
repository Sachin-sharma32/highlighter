type LexicalNodeLike = {
  type?: string;
  text?: string;
  children?: LexicalNodeLike[];
};

type LexicalSerializedNode = Record<string, unknown>;

const TEXT_FORMAT_BOLD = 1;
const TEXT_FORMAT_ITALIC = 2;
const TEXT_FORMAT_STRIKETHROUGH = 4;
const TEXT_FORMAT_CODE = 16;

function nodeText(node: LexicalNodeLike): string {
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.children)) return "";
  return node.children
    .map((c) => (c.type === "linebreak" ? "\n" : nodeText(c)))
    .join("");
}

/** Converts stored Lexical JSON (or plain text) into readable text for MCP/AI. */
export function noteContentToText(source: string, type?: string): string {
  if (type === "whiteboard") return "[Whiteboard canvas]";
  if (!source) return "";
  try {
    const parsed = JSON.parse(source) as {
      root?: LexicalNodeLike;
      elements?: unknown;
    };
    if (Array.isArray(parsed.elements)) return "[Whiteboard canvas]";
    const children = parsed.root?.children ?? [];
    return children
      .map((block) => nodeText(block))
      .join("\n")
      .trim();
  } catch {
    return source.trim();
  }
}

function makeTextNode(text: string, format = 0): LexicalSerializedNode {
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

function makeLinkNode(
  url: string,
  children: LexicalSerializedNode[],
): LexicalSerializedNode {
  return {
    children,
    direction: "ltr",
    format: "",
    indent: 0,
    type: "link",
    version: 1,
    rel: "noopener noreferrer",
    target: "_blank",
    title: null,
    url,
  };
}

function makeParagraphNode(
  children: LexicalSerializedNode[],
): LexicalSerializedNode {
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

function makeHeadingNode(
  tag: "h1" | "h2" | "h3",
  children: LexicalSerializedNode[],
): LexicalSerializedNode {
  return {
    children,
    direction: "ltr",
    format: "",
    indent: 0,
    type: "heading",
    version: 1,
    tag,
  };
}

function makeQuoteNode(
  children: LexicalSerializedNode[],
): LexicalSerializedNode {
  return {
    children,
    direction: "ltr",
    format: "",
    indent: 0,
    type: "quote",
    version: 1,
  };
}

function makeCodeNode(language: string, code: string): LexicalSerializedNode {
  const lines = code.split("\n");
  const children: LexicalSerializedNode[] = [];
  lines.forEach((line, idx) => {
    if (line) children.push(makeTextNode(line, 0));
    if (idx < lines.length - 1) {
      children.push({ type: "linebreak", version: 1 });
    }
  });
  return {
    children,
    direction: "ltr",
    format: "",
    indent: 0,
    type: "code",
    version: 1,
    language: language || "plain",
  };
}

function makeListItemNode(
  children: LexicalSerializedNode[],
  value: number,
  checked?: boolean,
): LexicalSerializedNode {
  const node: LexicalSerializedNode = {
    children,
    direction: "ltr",
    format: "",
    indent: 0,
    type: "listitem",
    version: 1,
    value,
  };
  if (typeof checked === "boolean") {
    node.checked = checked;
  }
  return node;
}

function makeListNode(
  listType: "bullet" | "number" | "check",
  items: LexicalSerializedNode[],
): LexicalSerializedNode {
  return {
    children: items,
    direction: "ltr",
    format: "",
    indent: 0,
    type: "list",
    version: 1,
    listType,
    start: 1,
    tag: listType === "number" ? "ol" : "ul",
  };
}

function makeTableCellNode(
  cellText: string,
  isHeader: boolean,
): LexicalSerializedNode {
  const inlineChildren = cellText.trim()
    ? parseInlineMarkdown(cellText.trim())
    : [];
  return {
    children: [makeParagraphNode(inlineChildren)],
    direction: "ltr",
    format: "",
    indent: 0,
    type: "tablecell",
    version: 1,
    backgroundColor: null,
    colSpan: 1,
    headerState: isHeader ? 1 : 0,
    rowSpan: 1,
    width: undefined,
  };
}

function makeTableRowNode(
  cells: string[],
  isHeader: boolean,
): LexicalSerializedNode {
  return {
    children: cells.map((cell) => makeTableCellNode(cell, isHeader)),
    direction: "ltr",
    format: "",
    indent: 0,
    type: "tablerow",
    version: 1,
  };
}

function makeTableNode(
  headerCells: string[],
  bodyRows: string[][],
): LexicalSerializedNode {
  const colCount = Math.max(
    headerCells.length,
    ...bodyRows.map((r) => r.length),
  );
  const pad = (row: string[]) =>
    row.length >= colCount
      ? row.slice(0, colCount)
      : [...row, ...Array<string>(colCount - row.length).fill("")];

  return {
    children: [
      makeTableRowNode(pad(headerCells), true),
      ...bodyRows.map((row) => makeTableRowNode(pad(row), false)),
    ],
    direction: "ltr",
    format: "",
    indent: 0,
    type: "table",
    version: 1,
  };
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-") || !trimmed.includes("|")) return false;
  const cells = splitTableRow(trimmed);
  return (
    cells.length > 0 &&
    cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, "")))
  );
}

const INLINE_PATTERN =
  /(\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|`([^`]+)`|\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*\n]+)\*|_([^_\n]+)_)/;

function parseInlineMarkdown(
  input: string,
  baseFormat = 0,
): LexicalSerializedNode[] {
  const nodes: LexicalSerializedNode[] = [];
  let rest = input;

  while (rest.length > 0) {
    const match = INLINE_PATTERN.exec(rest);
    if (!match || match.index === undefined) {
      if (rest) nodes.push(makeTextNode(rest, baseFormat));
      break;
    }

    if (match.index > 0) {
      nodes.push(makeTextNode(rest.slice(0, match.index), baseFormat));
    }

    const [
      full,
      ,
      linkText,
      linkUrl,
      codeText,
      boldItalicText,
      boldStarText,
      boldUnderText,
      strikeText,
      italicStarText,
      italicUnderText,
    ] = match;

    if (linkText !== undefined && linkUrl !== undefined) {
      nodes.push(
        makeLinkNode(linkUrl, parseInlineMarkdown(linkText, baseFormat)),
      );
    } else if (codeText !== undefined) {
      nodes.push(makeTextNode(codeText, baseFormat | TEXT_FORMAT_CODE));
    } else if (boldItalicText !== undefined) {
      nodes.push(
        ...parseInlineMarkdown(
          boldItalicText,
          baseFormat | TEXT_FORMAT_BOLD | TEXT_FORMAT_ITALIC,
        ),
      );
    } else if (boldStarText !== undefined || boldUnderText !== undefined) {
      nodes.push(
        ...parseInlineMarkdown(
          (boldStarText ?? boldUnderText)!,
          baseFormat | TEXT_FORMAT_BOLD,
        ),
      );
    } else if (strikeText !== undefined) {
      nodes.push(
        ...parseInlineMarkdown(
          strikeText,
          baseFormat | TEXT_FORMAT_STRIKETHROUGH,
        ),
      );
    } else if (italicStarText !== undefined || italicUnderText !== undefined) {
      nodes.push(
        ...parseInlineMarkdown(
          (italicStarText ?? italicUnderText)!,
          baseFormat | TEXT_FORMAT_ITALIC,
        ),
      );
    } else {
      nodes.push(makeTextNode(full, baseFormat));
    }

    rest = rest.slice(match.index + full.length);
  }

  return nodes;
}

type ParsedListLine = {
  indent: number;
  listType: "bullet" | "number" | "check";
  checked?: boolean;
  text: string;
};

function parseListLine(line: string): ParsedListLine | null {
  const expanded = line.replace(/\t/g, "  ");
  const checkMatch = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(expanded);
  if (checkMatch) {
    return {
      indent: checkMatch[1].length,
      listType: "check",
      checked: checkMatch[2].toLowerCase() === "x",
      text: checkMatch[3],
    };
  }
  const bulletMatch = /^(\s*)[-*+]\s+(.*)$/.exec(expanded);
  if (bulletMatch) {
    return {
      indent: bulletMatch[1].length,
      listType: "bullet",
      text: bulletMatch[2],
    };
  }
  const orderedMatch = /^(\s*)\d+[.)]\s+(.*)$/.exec(expanded);
  if (orderedMatch) {
    return {
      indent: orderedMatch[1].length,
      listType: "number",
      text: orderedMatch[2],
    };
  }
  return null;
}

function buildNestedList(
  lines: ParsedListLine[],
  startIdx: number,
  baseIndent: number,
): { node: LexicalSerializedNode; nextIdx: number } {
  const listType = lines[startIdx].listType;
  const items: LexicalSerializedNode[] = [];
  let i = startIdx;
  let value = 1;

  while (i < lines.length) {
    const current = lines[i];
    if (current.indent < baseIndent) break;
    if (current.indent === baseIndent && current.listType !== listType) break;

    if (current.indent > baseIndent) {
      const nested = buildNestedList(lines, i, current.indent);
      if (items.length > 0) {
        const prev = items[items.length - 1];
        const prevChildren = (prev.children as LexicalSerializedNode[]) ?? [];
        prevChildren.push(nested.node);
        prev.children = prevChildren;
      } else {
        items.push(makeListItemNode([nested.node], value++));
      }
      i = nested.nextIdx;
      continue;
    }

    items.push(
      makeListItemNode(
        parseInlineMarkdown(current.text),
        value++,
        current.checked,
      ),
    );
    i++;
  }

  return { node: makeListNode(listType, items), nextIdx: i };
}

/** Converts Markdown (headings, tables, lists, checklists, quotes, code, links, bold/italic) into Lexical editor JSON. */
export function markdownToLexicalJson(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const rootChildren: LexicalSerializedNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = /^```(\w*)\s*$/.exec(line.trim());
    if (fenceMatch) {
      const language = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      rootChildren.push(makeCodeNode(language, codeLines.join("\n")));
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
      rootChildren.push(makeParagraphNode([makeTextNode("———")]));
      i++;
      continue;
    }

    // GFM Markdown table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headerCells = splitTableRow(line);
      i += 2; // skip header & separator lines
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      rootChildren.push(makeTableNode(headerCells, bodyRows));
      continue;
    }

    // Heading (# .. ######)
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length, 3) as 1 | 2 | 3;
      const tag = `h${level}` as "h1" | "h2" | "h3";
      rootChildren.push(
        makeHeadingNode(tag, parseInlineMarkdown(headingMatch[2].trim())),
      );
      i++;
      continue;
    }

    // Blockquote (> ...)
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const quoteChildren: LexicalSerializedNode[] = [];
      quoteLines.forEach((ql, idx) => {
        if (ql.trim()) quoteChildren.push(...parseInlineMarkdown(ql.trim()));
        if (idx < quoteLines.length - 1) {
          quoteChildren.push({ type: "linebreak", version: 1 });
        }
      });
      rootChildren.push(makeQuoteNode(quoteChildren));
      continue;
    }

    // List (bullet, ordered, checklist — including nested)
    if (parseListLine(line)) {
      const parsedListLines: ParsedListLine[] = [];
      while (i < lines.length) {
        const parsed = parseListLine(lines[i]);
        if (!parsed) break;
        parsedListLines.push(parsed);
        i++;
      }
      let idx = 0;
      while (idx < parsedListLines.length) {
        const built = buildNestedList(
          parsedListLines,
          idx,
          parsedListLines[idx].indent,
        );
        rootChildren.push(built.node);
        idx = built.nextIdx;
      }
      continue;
    }

    // Normal paragraph (stop before headings, tables, lists, quotes, code fences, hr)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^(\s*[-*_]\s*){3,}$/.test(lines[i]) &&
      !parseListLine(lines[i]) &&
      !(
        lines[i].includes("|") &&
        i + 1 < lines.length &&
        isTableSeparatorLine(lines[i + 1])
      )
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    const paraChildren: LexicalSerializedNode[] = [];
    paraLines.forEach((pl, idx) => {
      paraChildren.push(...parseInlineMarkdown(pl));
      if (idx < paraLines.length - 1) {
        paraChildren.push({ type: "linebreak", version: 1 });
      }
    });
    rootChildren.push(makeParagraphNode(paraChildren));
  }

  if (rootChildren.length === 0) {
    rootChildren.push(makeParagraphNode([]));
  }

  return JSON.stringify({
    root: {
      children: rootChildren,
      direction: "ltr",
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });
}

/** Converts text/Markdown into Lexical editor JSON (used by MCP note creation & AI saves). */
export function textToLexicalJson(raw: string): string {
  return markdownToLexicalJson(raw);
}

/**
 * Append Markdown blocks directly onto an existing Lexical JSON document's root
 * children so existing images, links, tables, headings, and formatting survive.
 */
export function appendMarkdownToLexicalJson(
  existingContent: string,
  appendMarkdown: string,
): string {
  const appendedParsed = JSON.parse(markdownToLexicalJson(appendMarkdown)) as {
    root: { children: LexicalSerializedNode[] };
  };
  const newChildren = appendedParsed.root?.children ?? [];
  if (newChildren.length === 0) return existingContent;

  try {
    const existing = JSON.parse(existingContent) as {
      root?: {
        children?: LexicalSerializedNode[];
        [key: string]: unknown;
      };
      [key: string]: unknown;
    };
    if (existing?.root && Array.isArray(existing.root.children)) {
      return JSON.stringify({
        ...existing,
        root: {
          ...existing.root,
          children: [...existing.root.children, ...newChildren],
        },
      });
    }
  } catch {
    // Existing content wasn't Lexical JSON — merge as Markdown below.
  }

  const merged = existingContent.trim()
    ? `${existingContent.trim()}\n\n${appendMarkdown}`
    : appendMarkdown;
  return markdownToLexicalJson(merged);
}
