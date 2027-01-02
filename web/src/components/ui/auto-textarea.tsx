import * as React from "react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export interface AutoResizeTextareaProps extends Omit<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  "onKeyDown"
> {
  /** Called when pressing Enter without Shift (unless submitOnEnter is false). */
  onSubmitKey?: () => void;
  /** Called when pressing Escape. */
  onEscapeKey?: () => void;
  /** Set false (e.g. on touch phone sheets) to let plain Enter insert a newline. */
  submitOnEnter?: boolean;
  /** Max auto-grow height in pixels before internal scrolling kicks in. */
  maxHeightPx?: number;
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
}

/**
 * Lightweight auto-sizing multiline <textarea> supporting Shift+Enter newlines
 * and Enter-to-submit while staying visually compact for single-line entries.
 */
export const AutoResizeTextarea = React.forwardRef<
  HTMLTextAreaElement,
  AutoResizeTextareaProps
>(function AutoResizeTextarea(
  {
    className,
    value,
    onSubmitKey,
    onEscapeKey,
    submitOnEnter = true,
    maxHeightPx = 160,
    rows = 1,
    onKeyDown,
    ...props
  },
  forwardedRef,
) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  const setRef = (node: HTMLTextAreaElement | null) => {
    localRef.current = node;
    if (typeof forwardedRef === "function") {
      forwardedRef(node);
    } else if (forwardedRef) {
      forwardedRef.current = node;
    }
  };

  useEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(el.scrollHeight, maxHeightPx);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeightPx ? "auto" : "hidden";
  }, [value, maxHeightPx]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "Escape" && onEscapeKey) {
      e.preventDefault();
      onEscapeKey();
      return;
    }
    if (
      submitOnEnter &&
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing &&
      onSubmitKey
    ) {
      e.preventDefault();
      onSubmitKey();
    }
  }

  return (
    <textarea
      ref={setRef}
      rows={rows}
      value={value}
      onKeyDown={handleKeyDown}
      className={cn(
        "resize-none leading-snug outline-none placeholder:text-ink-4",
        className,
      )}
      {...props}
    />
  );
});
