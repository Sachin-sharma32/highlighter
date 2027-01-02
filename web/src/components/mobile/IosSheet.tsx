import * as React from "react";
import { useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { resetIosViewportAfterKeyboard } from "@/hooks/useVisualViewport";
import { cn } from "@/lib/utils";

/**
 * Native-feel iOS Page Sheet built over Radix Dialog (preserving full focus
 * management, portal stacking, and Escape support) with:
 * - Spring slide-up presentation (`rounded-t-[20px]`)
 * - Tactile drag grabber with velocity-aware swipe-down-to-dismiss
 * - Frosted sticky header (`leftAction` / centered `title` / `rightAction`)
 * - Safe-area bottom inset & `--keyboard-inset` support
 */
export function IosSheet({
  open,
  onOpenChange,
  title,
  subtitle,
  leftAction,
  rightAction,
  footer,
  height = "auto",
  hideHeader = false,
  dismissible = true,
  keyboardAware = false,
  testId,
  className,
  bodyClassName,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  subtitle?: string;
  leftAction?: React.ReactNode;
  rightAction?: React.ReactNode;
  footer?: React.ReactNode;
  height?: "auto" | "half" | "tall" | "full";
  hideHeader?: boolean;
  dismissible?: boolean;
  keyboardAware?: boolean;
  testId?: string;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startYRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const wasOpenRef = useRef(open);

  function blurActiveInput() {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  function closeSheet() {
    blurActiveInput();
    setDragY(0);
    setDragging(false);
    onOpenChange(false);
    resetIosViewportAfterKeyboard();
  }

  // Whenever the sheet transitions from open -> closed (including via external
  // state updates such as navigating to a search result), reset iOS viewport scroll.
  useEffect(() => {
    if (wasOpenRef.current && !open) {
      blurActiveInput();
      resetIosViewportAfterKeyboard();
    }
    wasOpenRef.current = open;
  }, [open]);

  function handleHandleTouchStart(e: React.TouchEvent) {
    if (!dismissible) return;
    startYRef.current = e.touches[0]?.clientY ?? null;
    startTimeRef.current = Date.now();
    setDragging(true);
  }

  function handleHandleTouchMove(e: React.TouchEvent) {
    if (!dismissible || startYRef.current === null) return;
    const currentY = e.touches[0]?.clientY ?? startYRef.current;
    const delta = currentY - startYRef.current;
    if (delta > 0) {
      setDragY(delta);
    } else {
      // Gentle rubber-band resistance upward
      setDragY(Math.max(-18, delta * 0.18));
    }
  }

  function handleHandleTouchEnd() {
    if (!dismissible || startYRef.current === null) return;
    const elapsed = Math.max(1, Date.now() - startTimeRef.current);
    const velocity = dragY / elapsed;
    const shouldClose = dragY > 110 || (dragY > 36 && velocity > 0.55);
    startYRef.current = null;
    setDragging(false);
    setDragY(0);
    if (shouldClose) {
      closeSheet();
    }
  }

  const heightClass =
    height === "full"
      ? "h-[94dvh]"
      : height === "tall"
        ? "h-[86dvh]"
        : height === "half"
          ? "max-h-[65dvh]"
          : "max-h-[90dvh]";

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !dismissible) return;
        if (!next) {
          closeSheet();
        } else {
          setDragY(0);
          setDragging(false);
          onOpenChange(true);
        }
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-testid={testId}
          onOpenAutoFocus={(e) => {
            // Prevent iOS Safari from scrolling the root viewport to an off-screen
            // sheet while its slide-up transform animation is still starting.
            e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            resetIosViewportAfterKeyboard();
          }}
          onEscapeKeyDown={(e) => {
            if (!dismissible) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (!dismissible) e.preventDefault();
          }}
          style={{
            transform:
              dragY !== 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
            transition: dragging ? "none" : "transform 280ms var(--ios-spring)",
            paddingBottom: keyboardAware
              ? "var(--keyboard-inset, 0px)"
              : undefined,
          }}
          className={cn(
            "animate-ios-sheet-up fixed inset-x-0 bottom-0 z-50 flex w-full flex-col overflow-hidden rounded-t-[22px] border-t border-rule/80 bg-[var(--ios-grouped-canvas)] font-ui shadow-[0_-12px_40px_rgba(0,0,0,0.22)] outline-none",
            heightClass,
            className,
          )}
        >
          <DialogPrimitive.Title className="sr-only">
            {title || "Sheet"}
          </DialogPrimitive.Title>

          {/* Drag grabber + optional frosted sticky header */}
          <div
            onTouchStart={handleHandleTouchStart}
            onTouchMove={handleHandleTouchMove}
            onTouchEnd={handleHandleTouchEnd}
            onTouchCancel={handleHandleTouchEnd}
            className={cn(
              "ios-chrome shrink-0 select-none",
              !hideHeader && "ios-glass ios-hairline-b",
            )}
          >
            {dismissible && (
              <div className="flex justify-center pb-1 pt-2.5">
                <span
                  aria-hidden="true"
                  className="h-[5px] w-10 rounded-full bg-[var(--ios-grabber)]"
                />
              </div>
            )}

            {!hideHeader && (
              <div className="grid min-h-[44px] grid-cols-[minmax(68px,1fr)_auto_minmax(68px,1fr)] items-center gap-2 px-4 pb-2.5 pt-0.5">
                <div className="flex items-center justify-start">
                  {leftAction}
                </div>
                <div className="min-w-0 text-center">
                  {title && (
                    <div className="truncate font-display text-[17px] font-semibold tracking-[-0.015em] text-ink">
                      {title}
                    </div>
                  )}
                  {subtitle && (
                    <div className="truncate text-[11px] text-ink-4">
                      {subtitle}
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-end">
                  {rightAction ??
                    (dismissible ? (
                      <button
                        type="button"
                        onClick={() => onOpenChange(false)}
                        className="min-h-[36px] rounded-full px-2.5 text-[15px] font-semibold text-accent-2 active:opacity-60"
                      >
                        Done
                      </button>
                    ) : null)}
                </div>
              </div>
            )}
          </div>

          {/* Scrollable content area */}
          <div
            className={cn(
              "ios-scroll min-h-0 flex-1 overflow-y-auto",
              !footer && "pb-[max(16px,env(safe-area-inset-bottom))]",
              bodyClassName,
            )}
          >
            {children}
          </div>

          {footer && (
            <div className="ios-glass ios-hairline-t shrink-0 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
              {footer}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export interface IosActionItem {
  label: string;
  icon?: React.ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  active?: boolean;
  testId?: string;
  onSelect: () => void | Promise<void>;
}

/**
 * Authentic iOS bottom Action Sheet (UIAlertController.Style.actionSheet):
 * Floating rounded action group + separated bold Cancel pill above home indicator.
 */
export function IosActionSheet({
  open,
  onOpenChange,
  title,
  description,
  actions,
  cancelLabel = "Cancel",
  testId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  actions: IosActionItem[];
  cancelLabel?: string;
  testId?: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-testid={testId}
          className="animate-ios-sheet-up fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-[440px] space-y-2 px-3 pb-[max(12px,env(safe-area-inset-bottom))] font-ui outline-none"
        >
          <DialogPrimitive.Title className="sr-only">
            {title || "Actions"}
          </DialogPrimitive.Title>

          <div className="ios-glass-elevated overflow-hidden rounded-[16px] border border-rule/70 shadow-paper-3">
            {(title || description) && (
              <div className="ios-hairline-b px-4 py-3 text-center">
                {title && (
                  <div className="font-display text-[15px] font-semibold text-ink">
                    {title}
                  </div>
                )}
                {description && (
                  <p className="mt-1 text-[12.5px] leading-relaxed text-ink-3">
                    {description}
                  </p>
                )}
              </div>
            )}

            <div className="divide-y divide-[var(--ios-hairline)]">
              {actions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  disabled={action.disabled}
                  data-testid={action.testId}
                  onClick={() => {
                    onOpenChange(false);
                    void action.onSelect();
                  }}
                  className={cn(
                    "ios-chrome flex min-h-[52px] w-full items-center justify-center gap-2.5 px-4 text-[16px] transition-colors active:bg-paper-2/90 disabled:opacity-40",
                    action.destructive
                      ? "font-medium text-red-600 dark:text-red-400"
                      : action.active
                        ? "font-semibold text-accent-2"
                        : "font-normal text-ink",
                  )}
                >
                  {action.icon && (
                    <span className="shrink-0 opacity-85">{action.icon}</span>
                  )}
                  <span>{action.label}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="ios-chrome flex min-h-[52px] w-full items-center justify-center rounded-[16px] border border-rule/70 bg-paper text-[16px] font-semibold text-accent-2 shadow-paper-2 transition-colors active:bg-paper-2"
          >
            {cancelLabel}
          </button>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
