type LexicalNodeLike = {
  type?: string;
  text?: string;
  format?: number | string;
  children?: LexicalNodeLike[];
};

export type InspectedNoteContent =
  | { kind: "whiteboard" }
  | { kind: "plain"; text: string }
  | { kind: "rich"; text: string };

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

function isPlainLexical(root: LexicalNodeLike): boolean {
  const blocks = root.children ?? [];
  for (const block of blocks) {
    if (block.type && block.type !== "paragraph") return false;
    const inline = block.children ?? [];
    for (const child of inline) {
      if (child.type && child.type !== "text" && child.type !== "linebreak") {
        return false;
      }
      if (typeof child.format === "number" && child.format !== 0) {
        return false;
      }
    }
  }
  return true;
}

function extractLines(root: LexicalNodeLike): string {
  const blocks = root.children ?? [];
  return blocks
    .map((block) => {
      if (Array.isArray(block.children)) {
        return block.children
          .map((child) => (child.type === "linebreak" ? "\n" : textOf(child)))
          .join("");
      }
      return textOf(block);
    })
    .join("\n");
}

export function inspectNoteContent(
  source: string | null | undefined,
  type?: "note" | "whiteboard",
): InspectedNoteContent {
  if (type === "whiteboard") return { kind: "whiteboard" };
  if (!source) return { kind: "plain", text: "" };
  try {
    const parsed = JSON.parse(source) as {
      root?: LexicalNodeLike;
      elements?: unknown;
    };
    if (Array.isArray(parsed.elements)) return { kind: "whiteboard" };
    if (parsed.root) {
      const text = extractLines(parsed.root);
      return isPlainLexical(parsed.root)
        ? { kind: "plain", text }
        : { kind: "rich", text };
    }
    return { kind: "plain", text: source };
  } catch {
    return { kind: "plain", text: source };
  }
}

/** Wraps plain text into a valid Lexical serialized editor state so notes
 *  created or edited from the extension open seamlessly in the web editor. */
export function buildLexicalContentFromText(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const children = lines.map((line) => ({
    children: line
      ? [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: line,
            type: "text",
            version: 1,
          },
        ]
      : [],
    direction: "ltr",
    format: "",
    indent: 0,
    type: "paragraph",
    version: 1,
    textFormat: 0,
    textStyle: "",
  }));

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
