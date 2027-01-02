import * as React from "react";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface SwipeActionConfig {
  label: string;
  icon: React.ReactNode;
  bgClassName: string;
  onTrigger: () => void;
}

const ACTION_WIDTH = 78;
const SNAP_THRESHOLD = 46;
const FULL_SWIPE_THRESHOLD = 148;

/**
 * 60fps iOS table-row horizontal swipe action container with directional lock
 * so vertical list scrolling is never hijacked.
 * - Swipe left reveals `rightAction` (e.g. Archive / Delete)
 * - Swipe right reveals `leftAction` (e.g. Star / Complete)
 */
export function IosSwipeRow({
  leftAction,
  rightAction,
  disabled = false,
  children,
  className,
}: {
  leftAction?: SwipeActionConfig;
  rightAction?: SwipeActionConfig;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const lockedAxisRef = useRef<"none" | "x" | "y">("none");

  function close() {
    setOffset(0);
  }

  function onTouchStart(e: React.TouchEvent) {
    if (disabled || (!leftAction && !rightAction)) return;
    const t = e.touches[0];
    if (!t) return;
    startXRef.current = t.clientX;
    startYRef.current = t.clientY;
    startOffsetRef.current = offset;
    lockedAxisRef.current = "none";
  }

  function onTouchMove(e: React.TouchEvent) {
    if (disabled || (!leftAction && !rightAction)) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - startXRef.current;
    const dy = t.clientY - startYRef.current;

    if (lockedAxisRef.current === "none") {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        lockedAxisRef.current = "y";
        return;
      }
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        lockedAxisRef.current = "x";
        setDragging(true);
      } else {
        return;
      }
    }

    if (lockedAxisRef.current !== "x") return;

    let raw = startOffsetRef.current + dx;
    if (raw > 0 && !leftAction) raw = 0;
    if (raw < 0 && !rightAction) raw = 0;

    // Elastic resistance past full action width
    const maxPull = FULL_SWIPE_THRESHOLD + 24;
    if (raw > ACTION_WIDTH) {
      raw = ACTION_WIDTH + (raw - ACTION_WIDTH) * 0.45;
    } else if (raw < -ACTION_WIDTH) {
      raw = -ACTION_WIDTH + (raw + ACTION_WIDTH) * 0.45;
    }
    raw = Math.max(-maxPull, Math.min(maxPull, raw));
    setOffset(raw);
  }

  function onTouchEnd() {
    if (lockedAxisRef.current !== "x") return;
    lockedAxisRef.current = "none";
    setDragging(false);

    if (leftAction && offset >= FULL_SWIPE_THRESHOLD * 0.8) {
      setOffset(0);
      leftAction.onTrigger();
      return;
    }
    if (rightAction && offset <= -FULL_SWIPE_THRESHOLD * 0.8) {
      setOffset(0);
      rightAction.onTrigger();
      return;
    }

    if (leftAction && offset > SNAP_THRESHOLD) {
      setOffset(ACTION_WIDTH);
    } else if (rightAction && offset < -SNAP_THRESHOLD) {
      setOffset(-ACTION_WIDTH);
    } else {
      setOffset(0);
    }
  }

  return (
    <div className={cn("relative overflow-hidden", className)}>
      {/* Revealed Left Action (when swiped right) */}
      {leftAction && offset > 0 && (
        <button
          type="button"
          onClick={() => {
            close();
            leftAction.onTrigger();
          }}
          style={{ width: Math.max(ACTION_WIDTH, offset) }}
          className={cn(
            "ios-chrome absolute inset-y-0 left-0 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-white",
            leftAction.bgClassName,
          )}
        >
          {leftAction.icon}
          <span>{leftAction.label}</span>
        </button>
      )}

      {/* Revealed Right Action (when swiped left) */}
      {rightAction && offset < 0 && (
        <button
          type="button"
          onClick={() => {
            close();
            rightAction.onTrigger();
          }}
          style={{ width: Math.max(ACTION_WIDTH, Math.abs(offset)) }}
          className={cn(
            "ios-chrome absolute inset-y-0 right-0 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-white",
            rightAction.bgClassName,
          )}
        >
          {rightAction.icon}
          <span>{rightAction.label}</span>
        </button>
      )}

      {/* Foreground row content */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onClickCapture={(e) => {
          if (offset !== 0) {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
        style={{
          transform: `translate3d(${offset}px, 0, 0)`,
          transition: dragging ? "none" : "transform 240ms var(--ios-spring)",
        }}
        className="relative z-10 bg-[var(--ios-grouped-card)]"
      >
        {children}
      </div>
    </div>
  );
}
