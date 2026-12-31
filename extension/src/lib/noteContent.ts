type LexicalNodeLike = {
  text?: string;
  children?: LexicalNodeLike[];
};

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

/** Wraps plain text into a valid Lexical serialized editor state so notes
 *  created from the extension open seamlessly in the web rich-text editor. */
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
