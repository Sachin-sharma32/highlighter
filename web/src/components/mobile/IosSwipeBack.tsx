import * as React from "react";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";

const EDGE_ZONE_PX = 28;
const TRIGGER_DISTANCE_PX = 92;

/**
 * Interactive iOS left-edge swipe-back container for pushed detail views.
 * Starting a horizontal drag within 28px of the left screen edge glides the
 * view smoothly right and triggers `onBack()` on release past threshold.
 */
export function IosSwipeBack({
  enabled = true,
  onBack,
  className,
  children,
}: {
  enabled?: boolean;
  onBack: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const [dragX, setDragX] = useState(0);
  const [active, setActive] = useState(false);

  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number>(0);
  const startTimeRef = useRef<number>(0);
  const lockedRef = useRef<"none" | "x" | "y">("none");

  function onTouchStart(e: React.TouchEvent) {
    if (!enabled) return;
    const t = e.touches[0];
    if (!t || t.clientX > EDGE_ZONE_PX) return;
    startXRef.current = t.clientX;
    startYRef.current = t.clientY;
    startTimeRef.current = Date.now();
    lockedRef.current = "none";
  }

  function onTouchMove(e: React.TouchEvent) {
    if (startXRef.current === null) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - startXRef.current;
    const dy = t.clientY - startYRef.current;

    if (lockedRef.current === "none") {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        lockedRef.current = "y";
        startXRef.current = null;
        return;
      }
      if (dx > 10) {
        lockedRef.current = "x";
        setActive(true);
      } else {
        return;
      }
    }

    if (lockedRef.current === "x") {
      setDragX(Math.max(0, Math.min(window.innerWidth, dx)));
    }
  }

  function onTouchEnd() {
    if (lockedRef.current !== "x") {
      startXRef.current = null;
      return;
    }
    const elapsed = Math.max(1, Date.now() - startTimeRef.current);
    const velocity = dragX / elapsed;
    const shouldPop =
      dragX >= TRIGGER_DISTANCE_PX || (dragX > 44 && velocity > 0.5);
    startXRef.current = null;
    lockedRef.current = "none";
    setActive(false);
    setDragX(0);
    if (shouldPop) {
      onBack();
    }
  }

  return (
    <div
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
      style={{
        transform: dragX > 0 ? `translate3d(${dragX}px, 0, 0)` : undefined,
        transition: active ? "none" : "transform 260ms var(--ios-spring)",
        boxShadow: dragX > 0 ? "-10px 0 30px rgba(0, 0, 0, 0.14)" : undefined,
      }}
      className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col", className)}
    >
      {children}
    </div>
  );
}
