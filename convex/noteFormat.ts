type LexicalNodeLike = {
  type?: string;
  text?: string;
  children?: LexicalNodeLike[];
};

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

/** Converts plain text (newline-separated paragraphs) into Lexical editor JSON. */
export function textToLexicalJson(raw: string): string {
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
