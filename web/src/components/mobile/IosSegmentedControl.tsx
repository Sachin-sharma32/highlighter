import * as React from "react";
import { cn } from "@/lib/utils";

export interface IosSegmentOption<T extends string> {
  value: T;
  label: string;
  badge?: number;
  icon?: React.ReactNode;
  testId?: string;
}

/**
 * Native iOS UISegmentedControl: full-width recessed track with an animated
 * elevated active thumb and crisp tactile typography.
 */
export function IosSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  options: readonly IosSegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const count = options.length;

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "ios-chrome relative grid rounded-[10px] bg-[var(--ios-fill-track)] p-[3px]",
        className,
      )}
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
    >
      {/* Animated sliding pill thumb */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-[3px] left-[3px] rounded-[8px] bg-paper shadow-[0_1px_3px_rgba(20,12,4,0.12),0_0.5px_1px_rgba(20,12,4,0.06)] transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] dark:bg-paper-2"
        style={{
          width: `calc((100% - 6px) / ${count})`,
          transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
        }}
      />

      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={selected}
            data-testid={opt.testId}
            onClick={() => onChange(opt.value)}
            className={cn(
              "relative z-10 flex h-[32px] items-center justify-center gap-1.5 rounded-[8px] px-2 text-[13px] transition-colors duration-150",
              selected
                ? "font-semibold text-ink"
                : "font-medium text-ink-3 active:opacity-70",
            )}
          >
            {opt.icon && (
              <span
                className={cn(
                  "shrink-0",
                  selected ? "text-accent-2" : "text-ink-4",
                )}
              >
                {opt.icon}
              </span>
            )}
            <span className="truncate">{opt.label}</span>
            {opt.badge !== undefined && opt.badge > 0 && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-px font-mono text-[10px] tabular-nums leading-tight",
                  selected
                    ? "bg-accent-tint text-accent-2"
                    : "bg-paper/60 text-ink-4",
                )}
              >
                {opt.badge > 99 ? "99+" : opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
