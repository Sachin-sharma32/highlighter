import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const LATEX_SYMBOLS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Sigma: "Σ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  cdot: "·",
  times: "×",
  div: "÷",
  pm: "±",
  mp: "∓",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  infty: "∞",
  sum: "∑",
  prod: "∏",
  int: "∫",
  sqrt: "√",
  partial: "∂",
  nabla: "∇",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  cup: "∪",
  cap: "∩",
  forall: "∀",
  exists: "∃",
  ldots: "…",
  dots: "…",
  cdots: "⋯",
};

/**
 * Converts common LaTeX expressions into clean, readable Unicode math so AI
 * answers don't show raw backslashes (zero extra bundle dependencies).
 */
function formatReadableMath(raw: string): string {
  let out = raw.trim();
  // Unwrap \text{...}, \mathrm{...}, \mathbf{...}, \operatorname{...}
  out = out.replace(
    /\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}/g,
    "$1",
  );
  // Simplify \frac{a}{b} -> (a)/(b)
  out = out.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)");
  // Replace known LaTeX command names with Unicode symbols BEFORE \hat/\bar
  // so adjacent tokens like \cdot\hat p don't merge into \cdotp.
  out = out.replace(/\\([A-Za-z]+)/g, (match, name: string) =>
    Object.hasOwn(LATEX_SYMBOLS, name) ? LATEX_SYMBOLS[name] : match,
  );
  // Simplify \hat{x} / \hat x -> x̂, \bar{x} -> x̄
  out = out.replace(/\\hat\s*\{?([A-Za-z])\}?/g, "$1\u0302");
  out = out.replace(/\\bar\s*\{?([A-Za-z])\}?/g, "$1\u0304");
  // Remove braces around simple subscripts/superscripts like S_{t-1} -> S_t-1
  out = out.replace(/([_^])\{([^{}]*)\}/g, "$1$2");
  // Collapse stray backslashes used for spacing (\, \; \ )
  out = out.replace(/\\[,;:\s!]/g, " ");
  return out.replace(/\s+/g, " ").trim();
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i++;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

type TableAlign = "left" | "center" | "right";

function parseTableSeparator(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("-") || !trimmed.includes("|")) return null;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) aligns.push("center");
    else if (cell.endsWith(":")) aligns.push("right");
    else aligns.push("left");
  }
  return aligns;
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  // Handle links, inline code, inline LaTeX math (\(...\) or $$..$$), bold,
  // strikethrough, and italic without dangerouslySetInnerHTML.
  const pattern =
    /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|`[^`]+`|\\\([\s\S]+?\\\)|\$\$[\s\S]+?\$\$|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*)/g;
  const parts = text.split(pattern);

  return parts.map((part, i) => {
    if (!part) return null;
    const key = `${keyPrefix}-${i}`;

    // Safe HTTP/HTTPS link
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={key}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-accent-2 underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
        >
          {linkMatch[1]}
        </a>
      );
    }

    // Inline code
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-paper-3/80 px-1 py-0.5 font-mono text-[0.88em] text-ink"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    // Inline LaTeX math: \(...\) or $$...$$
    if (
      (part.startsWith("\\(") && part.endsWith("\\)") && part.length > 4) ||
      (part.startsWith("$$") && part.endsWith("$$") && part.length > 4)
    ) {
      return (
        <span
          key={key}
          className="rounded bg-paper-3/55 px-1 py-px font-mono text-[0.88em] text-ink"
        >
          {formatReadableMath(part.slice(2, -2))}
        </span>
      );
    }

    // Bold + italic
    if (part.startsWith("***") && part.endsWith("***") && part.length > 6) {
      return (
        <strong key={key} className="font-semibold italic text-ink">
          {renderInline(part.slice(3, -3), key)}
        </strong>
      );
    }

    // Bold
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-ink">
          {renderInline(part.slice(2, -2), key)}
        </strong>
      );
    }

    // Strikethrough
    if (part.startsWith("~~") && part.endsWith("~~") && part.length > 4) {
      return (
        <del key={key} className="text-ink-3 line-through">
          {renderInline(part.slice(2, -2), key)}
        </del>
      );
    }

    // Italic
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={key} className="italic">
          {renderInline(part.slice(1, -1), key)}
        </em>
      );
    }

    return <Fragment key={key}>{part}</Fragment>;
  });
}

function isTableStart(lines: string[], idx: number): TableAlign[] | null {
  const line = lines[idx] ?? "";
  if (!line.includes("|") || idx + 1 >= lines.length) return null;
  return parseTableSeparator(lines[idx + 1] ?? "");
}

function isBlockStart(lines: string[], idx: number): boolean {
  const trimmed = (lines[idx] ?? "").trim();
  if (!trimmed) return true;
  if (/^(#{1,6})\s+/.test(trimmed)) return true;
  if (/^[-*•]\s+/.test(trimmed)) return true;
  if (/^\d+\.\s+/.test(trimmed)) return true;
  if (trimmed.startsWith("> ")) return true;
  if (trimmed.startsWith("```")) return true;
  if (trimmed.startsWith("\\[") || trimmed === "$$") return true;
  if (/^(\s*[-*_]\s*){3,}$/.test(trimmed)) return true;
  if (isTableStart(lines, idx)) return true;
  return false;
}

const ALIGN_CLASS: Record<TableAlign, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

/**
 * Lightweight, safe React Markdown renderer for AI answers and note summaries
 * (headings, GFM tables, lists, blockquotes, code blocks, links, readable math;
 * no dangerouslySetInnerHTML).
 */
export function SimpleMarkdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="overflow-x-auto rounded-md border border-rule bg-paper px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-2"
        >
          {codeLines.join("\n")}
        </pre>,
      );
      continue;
    }

    // Display math block: \[ ... \] or $$ ... $$
    if (trimmed.startsWith("\\[") || trimmed === "$$") {
      const endToken = trimmed.startsWith("\\[") ? "\\]" : "$$";
      const mathLines: string[] = [];
      if (trimmed.startsWith("\\[") && trimmed.endsWith("\\]")) {
        mathLines.push(trimmed.slice(2, -2));
        i++;
      } else {
        const rest = trimmed.slice(2).trim();
        if (rest) mathLines.push(rest);
        i++;
        while (i < lines.length && !lines[i]!.trim().includes(endToken)) {
          mathLines.push(lines[i]!.trim());
          i++;
        }
        if (i < lines.length) {
          const closing = lines[i]!.trim().replace(endToken, "").trim();
          if (closing) mathLines.push(closing);
          i++;
        }
      }
      blocks.push(
        <div
          key={`math-${i}`}
          className="overflow-x-auto rounded-md border border-rule bg-paper px-3 py-2 text-center font-mono text-[12px] text-ink"
        >
          {formatReadableMath(mathLines.join(" "))}
        </div>,
      );
      continue;
    }

    // Horizontal rule
    if (/^(\s*[-*_]\s*){3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-2 border-rule" />);
      i++;
      continue;
    }

    // GFM Markdown table
    const tableAligns = isTableStart(lines, i);
    if (tableAligns) {
      const headerCells = splitTableRow(rawLine);
      i += 2; // skip header + separator line
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes("|")) {
        bodyRows.push(splitTableRow(lines[i]!));
        i++;
      }
      const colCount = Math.max(
        headerCells.length,
        tableAligns.length,
        ...bodyRows.map((r) => r.length),
      );
      const padRow = (cells: string[]) =>
        Array.from({ length: colCount }, (_, idx) => cells[idx] ?? "");

      blocks.push(
        <div
          key={`tbl-${i}`}
          className="overflow-x-auto rounded-lg border border-rule bg-paper"
        >
          <table className="w-full border-collapse text-[12px]">
            <thead className="border-b border-rule bg-paper-2">
              <tr>
                {padRow(headerCells).map((cell, colIdx) => (
                  <th
                    key={colIdx}
                    className={cn(
                      "px-3 py-2 align-top font-semibold text-ink-2",
                      ALIGN_CLASS[tableAligns[colIdx] ?? "left"],
                    )}
                  >
                    {renderInline(cell, `th-${i}-${colIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rowIdx) => (
                <tr
                  key={rowIdx}
                  className="border-b border-rule last:border-b-0 even:bg-paper-2/45"
                >
                  {padRow(row).map((cell, colIdx) => (
                    <td
                      key={colIdx}
                      className={cn(
                        "px-3 py-2 align-top leading-relaxed text-ink",
                        ALIGN_CLASS[tableAligns[colIdx] ?? "left"],
                      )}
                    >
                      {renderInline(cell, `td-${i}-${rowIdx}-${colIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings (# .. ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      blocks.push(
        <div
          key={`h-${i}`}
          className={cn(
            "font-display font-medium text-ink",
            level === 1
              ? "mt-2 text-[15px] leading-snug"
              : level === 2
                ? "mt-2.5 text-[13px] leading-snug"
                : "mt-2 text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-2",
          )}
        >
          {renderInline(text, `h-${i}`)}
        </div>,
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("> ")) {
        quoteLines.push(lines[i]!.trim().slice(2));
        i++;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="border-l-2 border-accent/50 pl-3 italic text-ink-2"
        >
          {renderInline(quoteLines.join(" "), `bq-${i}`)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^[-*•]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc space-y-1 pl-4">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ul-${i}-${idx}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal space-y-1 pl-4">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ol-${i}-${idx}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (stop cleanly before any new block element such as a table)
    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i]!.trim());
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="leading-relaxed">
        {renderInline(paraLines.join(" "), `p-${i}`)}
      </p>,
    );
  }

  return (
    <div
      className={cn(
        "space-y-2 text-[13px] text-ink [&_*:first-child]:mt-0",
        className,
      )}
    >
      {blocks}
    </div>
  );
}
