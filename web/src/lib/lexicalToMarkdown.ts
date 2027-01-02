type LexicalNode = {
  type?: string;
  text?: string;
  format?: number | string;
  tag?: string;
  url?: string;
  src?: string;
  altText?: string;
  language?: string;
  listType?: "bullet" | "number" | "check";
  checked?: boolean;
  start?: number;
  headerState?: number;
  children?: LexicalNode[];
};

const FORMAT_BOLD = 1;
const FORMAT_ITALIC = 2;
const FORMAT_STRIKETHROUGH = 4;
const FORMAT_CODE = 16;

function renderInline(node: LexicalNode): string {
  if (node.type === "linebreak") return "\n";
  if (node.type === "tab") return "\t";
  if (node.type === "image") {
    const alt = (node.altText ?? "image").replace(/\]/g, "");
    const src = node.src ?? "";
    return src ? `![${alt}](${src})` : "";
  }
  if (node.type === "link" || node.type === "autolink") {
    const inner = (node.children ?? []).map(renderInline).join("");
    const url = node.url ?? "";
    if (!url) return inner;
    return `[${inner || url}](${url})`;
  }
  if (typeof node.text === "string") {
    let text = node.text;
    const fmt = typeof node.format === "number" ? node.format : 0;
    if (!text) return "";
    if (fmt & FORMAT_CODE) {
      return `\`${text.replace(/`/g, "\\`")}\``;
    }
    if (fmt & FORMAT_BOLD && fmt & FORMAT_ITALIC) {
      text = `***${text}***`;
    } else if (fmt & FORMAT_BOLD) {
      text = `**${text}**`;
    } else if (fmt & FORMAT_ITALIC) {
      text = `*${text}*`;
    }
    if (fmt & FORMAT_STRIKETHROUGH) {
      text = `~~${text}~~`;
    }
    return text;
  }
  if (Array.isArray(node.children)) {
    return node.children.map(renderInline).join("");
  }
  return "";
}

function renderList(node: LexicalNode, depth = 0): string {
  const indent = "  ".repeat(depth);
  const items = node.children ?? [];
  const start = typeof node.start === "number" ? node.start : 1;
  const lines: string[] = [];

  items.forEach((item, idx) => {
    if (item.type !== "listitem") return;
    const children = item.children ?? [];
    const nestedLists: LexicalNode[] = [];
    const inlineParts: string[] = [];

    for (const child of children) {
      if (child.type === "list") {
        nestedLists.push(child);
      } else {
        inlineParts.push(renderInline(child));
      }
    }

    const prefix =
      node.listType === "number"
        ? `${start + idx}. `
        : node.listType === "check"
          ? `- [${item.checked ? "x" : " "}] `
          : "- ";
    const text = inlineParts.join("").trim();
    if (text || nestedLists.length === 0) {
      lines.push(`${indent}${prefix}${text}`);
    }
    for (const nested of nestedLists) {
      lines.push(renderList(nested, depth + 1));
    }
  });

  return lines.join("\n");
}

function renderTable(node: LexicalNode): string {
  const rows = (node.children ?? []).filter((r) => r.type === "tablerow");
  if (rows.length === 0) return "";
  const matrix = rows.map((row) =>
    (row.children ?? [])
      .filter((c) => c.type === "tablecell")
      .map((cell) =>
        (cell.children ?? [])
          .map(renderInline)
          .join(" ")
          .replace(/\s+/g, " ")
          .replace(/\|/g, "\\|")
          .trim(),
      ),
  );
  const colCount = Math.max(...matrix.map((r) => r.length), 1);
  const pad = (r: string[]) =>
    r.length >= colCount
      ? r
      : [...r, ...Array<string>(colCount - r.length).fill("")];

  const header = pad(matrix[0] ?? []);
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...matrix.slice(1).map((r) => `| ${pad(r).join(" | ")} |`),
  ];
  return lines.join("\n");
}

function renderBlock(node: LexicalNode): string {
  switch (node.type) {
    case "heading": {
      const levelMatch = /^h([1-6])$/i.exec(node.tag ?? "h2");
      const level = levelMatch ? Number(levelMatch[1]) : 2;
      const content = (node.children ?? []).map(renderInline).join("").trim();
      return content ? `${"#".repeat(level)} ${content}` : "";
    }
    case "quote": {
      const content = (node.children ?? []).map(renderInline).join("").trim();
      if (!content) return "";
      return content
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    }
    case "code": {
      const lang =
        node.language && node.language !== "plain" ? node.language : "";
      const code = (node.children ?? [])
        .map((c) => (c.type === "linebreak" ? "\n" : (c.text ?? "")))
        .join("");
      return `\`\`\`${lang}\n${code}\n\`\`\``;
    }
    case "list":
      return renderList(node, 0);
    case "table":
      return renderTable(node);
    case "horizontalrule":
      return "---";
    case "image":
      return renderInline(node);
    default: {
      return (node.children ?? []).map(renderInline).join("").trimEnd();
    }
  }
}

/**
 * Converts stored Lexical JSON (or plain text) into clean GFM / Obsidian Markdown.
 */
export function lexicalJsonToMarkdown(
  source: string | null | undefined,
  noteType?: string,
): string {
  if (noteType === "whiteboard") {
    return "_Excalidraw whiteboard canvas — included in JSON backups._";
  }
  if (!source) return "";
  try {
    const parsed = JSON.parse(source) as {
      root?: LexicalNode;
      elements?: unknown;
    };
    if (Array.isArray(parsed.elements)) {
      return "_Excalidraw whiteboard canvas — included in JSON backups._";
    }
    const children = parsed.root?.children ?? [];
    return children
      .map(renderBlock)
      .filter((block) => block.length > 0)
      .join("\n\n")
      .trim();
  } catch {
    return source.trim();
  }
}
