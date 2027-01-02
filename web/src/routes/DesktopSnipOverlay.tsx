import { useEffect, useState } from "react";
import { Loader2, ScanText } from "lucide-react";
import {
  cancelScreenSnip,
  completeScreenSnip,
  getPendingSnip,
  subscribeDesktopSnipReady,
  type DesktopSnipPreview,
} from "@/lib/desktop";
import { normalizeSnipRect } from "@/lib/desktopCapture";

type DragState = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
};

export default function DesktopSnipOverlay() {
  const [preview, setPreview] = useState<DesktopSnipPreview | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [recognizing, setRecognizing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;

    void getPendingSnip().then((pending) => {
      if (active && pending) {
        setPreview(pending);
        setDrag(null);
        setRecognizing(false);
        setError(null);
      }
    });

    void subscribeDesktopSnipReady((next) => {
      if (!active) return;
      setPreview(next);
      setDrag(null);
      setRecognizing(false);
      setError(null);
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setDrag(null);
        void cancelScreenSnip();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      active = false;
      window.removeEventListener("keydown", onKeyDown);
      unsub?.();
    };
  }, []);

  function handleMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0 || recognizing) return;
    setError(null);
    setDrag({
      startX: e.clientX,
      startY: e.clientY,
      currentX: e.clientX,
      currentY: e.clientY,
    });
  }

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    if (!drag || recognizing) return;
    setDrag((prev) =>
      prev ? { ...prev, currentX: e.clientX, currentY: e.clientY } : null,
    );
  }

  async function handleMouseUp(e: React.MouseEvent<HTMLDivElement>) {
    if (!drag || !preview || recognizing) return;
    const rect = normalizeSnipRect({
      startX: drag.startX,
      startY: drag.startY,
      endX: e.clientX,
      endY: e.clientY,
      displayWidth: window.innerWidth,
      displayHeight: window.innerHeight,
      imageWidth: preview.width,
      imageHeight: preview.height,
    });

    if (!rect) {
      setDrag(null);
      return;
    }

    setRecognizing(true);
    try {
      await completeScreenSnip(rect);
      setDrag(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not run Windows OCR",
      );
      setDrag(null);
    } finally {
      setRecognizing(false);
    }
  }

  const selectionBox = drag
    ? {
        left: Math.min(drag.startX, drag.currentX),
        top: Math.min(drag.startY, drag.currentY),
        width: Math.abs(drag.currentX - drag.startX),
        height: Math.abs(drag.currentY - drag.startY),
      }
    : null;

  return (
    <div
      data-testid="desktop-snip-overlay"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={(e) => void handleMouseUp(e)}
      className="fixed inset-0 select-none overflow-hidden bg-black cursor-crosshair"
    >
      {preview && (
        <img
          src={preview.imageDataUrl}
          alt="Frozen screen capture"
          draggable={false}
          className="pointer-events-none h-full w-full object-fill"
        />
      )}

      {/* Dimming scrim when not actively dragging */}
      {!selectionBox && (
        <div className="pointer-events-none fixed inset-0 bg-black/35" />
      )}

      {/* Live cutout box */}
      {selectionBox && (
        <div
          className="pointer-events-none fixed border-[1.5px] border-accent bg-transparent"
          style={{
            left: selectionBox.left,
            top: selectionBox.top,
            width: selectionBox.width,
            height: selectionBox.height,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
          }}
        >
          <span className="absolute -top-6 left-0 rounded-md bg-ink px-1.5 py-0.5 font-mono text-[10px] text-paper shadow-paper-2">
            {Math.round(selectionBox.width)} × {Math.round(selectionBox.height)}
          </span>
        </div>
      )}

      {/* Top instruction bar */}
      <div className="pointer-events-none fixed left-1/2 top-5 z-10 -translate-x-1/2">
        <div className="inline-flex items-center gap-2 rounded-lg border border-rule-2 bg-paper/95 px-3.5 py-2 text-xs text-ink shadow-paper-3 backdrop-blur-md">
          {recognizing ? (
            <>
              <Loader2 size={13} className="animate-spin text-accent-2" />
              <span>Recognizing text with Windows OCR…</span>
            </>
          ) : (
            <>
              <ScanText size={13} className="text-accent-2" />
              <span>
                Drag over any text to capture with Windows OCR
                {preview?.source.appName ? ` · ${preview.source.appName}` : ""}
              </span>
              <span className="font-mono text-[10px] text-ink-4">
                Esc to cancel
              </span>
            </>
          )}
        </div>
        {error && (
          <div className="mt-2 rounded-md border border-red-500/40 bg-paper px-3 py-1.5 text-center text-xs text-red-600 shadow-paper-2">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
