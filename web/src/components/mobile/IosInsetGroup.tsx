import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Native iOS Inset Grouped section (like Apple Notes, Settings, Things 3).
 * Elevates rows onto a crisp `rounded-[14px]` card with `0.5px` inset hairlines
 * aligned past leading icons.
 */
export function IosInsetGroup({
  title,
  headerRight,
  footer,
  children,
  className,
}: {
  title?: string;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-1.5", className)}>
      {(title || headerRight) && (
        <div className="flex items-center justify-between px-4">
          {title ? (
            <h3 className="m-0 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
              {title}
            </h3>
          ) : (
            <span />
          )}
          {headerRight}
        </div>
      )}
      <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)] shadow-[0_1px_2px_rgba(30,18,8,0.03)]">
        {children}
      </div>
      {footer && (
        <p className="m-0 px-4 text-[12px] leading-relaxed text-ink-4">
          {footer}
        </p>
      )}
    </section>
  );
}

/**
 * Single row inside an `IosInsetGroup`. Minimum 48px touch target, active tap
 * wash, optional rounded icon badge, trailing value/badge, and disclosure chevron.
 */
export function IosInsetRow({
  icon,
  iconBg,
  label,
  subtitle,
  value,
  chevron = false,
  destructive = false,
  trailing,
  showDivider = true,
  onClick,
  testId,
  className,
}: {
  icon?: React.ReactNode;
  iconBg?: string;
  label: React.ReactNode;
  subtitle?: React.ReactNode;
  value?: React.ReactNode;
  chevron?: boolean;
  destructive?: boolean;
  trailing?: React.ReactNode;
  showDivider?: boolean;
  onClick?: () => void;
  testId?: string;
  className?: string;
}) {
  const interactive = Boolean(onClick);
  const Comp = interactive ? "button" : "div";

  return (
    <div className="relative">
      <Comp
        type={interactive ? "button" : undefined}
        onClick={onClick}
        data-testid={testId}
        className={cn(
          "ios-chrome flex min-h-[50px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-100",
          interactive && "active:bg-paper-2/90",
          className,
        )}
      >
        {icon && (
          <span
            className={cn(
              "flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px]",
              iconBg ?? "bg-paper-2 text-accent-2",
            )}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div
            className={cn(
              "truncate text-[15.5px] leading-snug",
              destructive
                ? "font-medium text-red-600 dark:text-red-400"
                : "text-ink",
            )}
          >
            {label}
          </div>
          {subtitle && (
            <div className="mt-0.5 truncate text-[12.5px] leading-tight text-ink-4">
              {subtitle}
            </div>
          )}
        </div>
        {value !== undefined && value !== null && (
          <span className="shrink-0 font-ui text-[14px] tabular-nums text-ink-4">
            {value}
          </span>
        )}
        {trailing}
        {chevron && (
          <ChevronRight
            size={16}
            className="-mr-1 shrink-0 text-ink-4/65"
            aria-hidden="true"
          />
        )}
      </Comp>
      {showDivider && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none h-[0.5px] bg-[var(--ios-hairline)]",
            icon ? "ml-[58px]" : "ml-4",
          )}
        />
      )}
    </div>
  );
}
