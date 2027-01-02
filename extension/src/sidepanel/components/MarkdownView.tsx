import type { ReactNode } from "react";
import { parseMarkdownBlocks } from "@/lib/companionContent";

/**
 * Renders simple inline markdown (`**bold**`, `*italic*`, `` `code` ``)
 * safely using pure React nodes (zero `dangerouslySetInnerHTML`).
 */
function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-paper-3 px-1 py-0.5 font-mono text-[10.5px] text-ink"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function MarkdownView({ content }: { content: string }) {
  const blocks = parseMarkdownBlocks(content);

  return (
    <div className="space-y-2 text-[12px] leading-relaxed text-ink-2">
      {blocks.map((block, idx) => {
        if (block.type === "heading") {
          return (
            <div
              key={idx}
              className={
                block.level === 1
                  ? "pt-1 font-display text-[14px] font-semibold text-ink"
                  : block.level === 2
                    ? "pt-1 font-display text-[13px] font-semibold text-ink"
                    : "pt-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-accent-2"
              }
            >
              {renderInline(block.text)}
            </div>
          );
        }
        if (block.type === "code") {
          return (
            <pre
              key={idx}
              className="overflow-x-auto rounded-md border border-rule bg-paper-2 px-2.5 py-2 font-mono text-[10.5px] leading-snug text-ink"
            >
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-accent pl-2.5 font-display text-[12px] italic text-ink-3"
            >
              {renderInline(block.text)}
            </blockquote>
          );
        }
        if (block.type === "ul") {
          return (
            <ul key={idx} className="list-disc space-y-1 pl-4">
              {block.items.map((item, i) => (
                <li key={i}>{renderInline(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={idx} className="list-decimal space-y-1 pl-4">
              {block.items.map((item, i) => (
                <li key={i}>{renderInline(item)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={idx} className="m-0">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
}
