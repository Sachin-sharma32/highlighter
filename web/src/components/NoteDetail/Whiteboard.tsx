import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type {
  ExcalidrawInitialDataState,
  ExcalidrawImperativeAPI,
  BinaryFiles,
  AppState,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { Hand, PenTool } from "lucide-react";
import "@excalidraw/excalidraw/index.css";
import { useIsMobile } from "@/hooks/useIsMobile";
import {
  decideStylusToolOnPointerDown,
  readStylusPrefs,
  saveStylusPrefs,
  shouldBlockTouchForPalmRejection,
  type StylusInkPrefs,
} from "@/lib/stylusInk";

const SAVE_DEBOUNCE_MS = 2000;

type SceneElements = readonly OrderedExcalidrawElement[];
type SceneAppState = Partial<AppState>;
type SceneFiles = BinaryFiles;

type StoredScene = {
  engine: "excalidraw";
  elements: SceneElements;
  appState?: {
    viewBackgroundColor?: string;
    gridSize?: number | null;
  };
  files?: SceneFiles;
};

function currentColorScheme(): "light" | "dark" {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function parseScene(raw: string): StoredScene | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredScene> & {
      elements?: unknown;
    };
    // Gracefully ignore legacy tldraw snapshots or malformed JSON so old
    // whiteboard rows still open to a usable blank canvas instead of crashing.
    if (Array.isArray(parsed.elements)) {
      return {
        engine: "excalidraw",
        elements: parsed.elements as SceneElements,
        appState: parsed.appState,
        files: parsed.files,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function sceneSignature(
  elements: readonly { id: string; version?: number; isDeleted?: boolean }[],
  viewBackgroundColor?: string,
  gridSize?: number | null,
): string {
  const elSig = elements
    .map((el) => `${el.id}:${el.version ?? 0}:${el.isDeleted ? 1 : 0}`)
    .join("|");
  return `${viewBackgroundColor ?? ""}#${gridSize ?? ""}#${elSig}`;
}

type WhiteboardProps = {
  initialContent: string;
  onChange: (serialized: string) => void;
};

// Legacy defaults that were saved before we switched to inheriting `--paper`.
const LEGACY_DEFAULT_BGS = new Set(["#f7f5f0", "#1e1b18"]);

function resolveInitialBackground(saved?: string): string {
  if (!saved || LEGACY_DEFAULT_BGS.has(saved.toLowerCase())) {
    return "transparent";
  }
  return saved;
}

export default function Whiteboard({
  initialContent,
  onChange,
}: WhiteboardProps) {
  const isMobile = useIsMobile();
  const [theme, setTheme] = useState<"light" | "dark">(currentColorScheme);
  const [excalidrawAPI, setExcalidrawAPI] =
    useState<ExcalidrawImperativeAPI | null>(null);
  const [initialData] = useState<ExcalidrawInitialDataState>(() => {
    const saved = parseScene(initialContent);
    return {
      elements: saved?.elements ?? [],
      appState: {
        viewBackgroundColor: resolveInitialBackground(
          saved?.appState?.viewBackgroundColor,
        ),
        gridSize: saved?.appState?.gridSize ?? undefined,
      },
      files: saved?.files,
    };
  });

  const [legacySnapshot, setLegacySnapshot] = useState<string | null>(() => {
    if (!initialContent) return null;
    return parseScene(initialContent) ? null : initialContent;
  });
  const [stylusPrefs, setStylusPrefs] = useState<StylusInkPrefs>(() =>
    readStylusPrefs(),
  );
  const [stylusDetected, setStylusDetected] = useState(false);
  const [stylusMenuOpen, setStylusMenuOpen] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stylusPrefsRef = useRef<StylusInkPrefs>(stylusPrefs);
  const restoreToolAfterEraserRef = useRef<string | null>(null);
  const pendingPayloadRef = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  const lastEmittedRef = useRef<string>(initialContent);
  const lastSignatureRef = useRef<string>(
    sceneSignature(
      initialData.elements ?? [],
      initialData.appState?.viewBackgroundColor,
      initialData.appState?.gridSize,
    ),
  );

  const flushPending = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const pending = pendingPayloadRef.current;
    if (!pending) return;
    pendingPayloadRef.current = null;
    lastEmittedRef.current = pending;
    onChangeRef.current(pending);
  }, []);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    stylusPrefsRef.current = stylusPrefs;
  }, [stylusPrefs]);

  // Windows Ink / Stylus integration:
  // 1) Auto-switch to Freedraw when a stylus touches down on selection/hand.
  // 2) Support Surface Pen / Wacom tail & barrel eraser (restore previous tool on lift).
  // 3) Palm rejection: when Pen-only mode is enabled, block finger touch events on the canvas.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !excalidrawAPI) return;

    const isCanvasTarget = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest("canvas"));

    const onPointerDownCapture = (e: PointerEvent) => {
      const prefs = stylusPrefsRef.current;
      if (
        isCanvasTarget(e.target) &&
        shouldBlockTouchForPalmRejection(e, prefs)
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (e.pointerType !== "pen") return;
      setStylusDetected(true);
      if (!isCanvasTarget(e.target)) return;

      const currentTool = excalidrawAPI.getAppState()?.activeTool?.type;
      const decision = decideStylusToolOnPointerDown(e, currentTool, prefs);
      if (decision.nextTool) {
        if (decision.restoreToolOnUp) {
          restoreToolAfterEraserRef.current = decision.restoreToolOnUp;
        }
        excalidrawAPI.setActiveTool({ type: decision.nextTool });
      }
    };

    const onPointerMoveCapture = (e: PointerEvent) => {
      if (
        isCanvasTarget(e.target) &&
        shouldBlockTouchForPalmRejection(e, stylusPrefsRef.current)
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onPointerUpCapture = (e: PointerEvent) => {
      if (e.pointerType !== "pen") return;
      const restore = restoreToolAfterEraserRef.current;
      if (restore) {
        restoreToolAfterEraserRef.current = null;
        if (restore !== "custom" && restore !== "image") {
          excalidrawAPI.setActiveTool({
            type: restore as
              | "selection"
              | "hand"
              | "freedraw"
              | "eraser"
              | "rectangle"
              | "diamond"
              | "ellipse"
              | "arrow"
              | "line"
              | "text"
              | "frame"
              | "laser",
          });
        } else {
          excalidrawAPI.setActiveTool({ type: "freedraw" });
        }
      }
    };

    host.addEventListener("pointerdown", onPointerDownCapture, true);
    host.addEventListener("pointermove", onPointerMoveCapture, true);
    host.addEventListener("pointerup", onPointerUpCapture, true);
    host.addEventListener("pointercancel", onPointerUpCapture, true);
    return () => {
      host.removeEventListener("pointerdown", onPointerDownCapture, true);
      host.removeEventListener("pointermove", onPointerMoveCapture, true);
      host.removeEventListener("pointerup", onPointerUpCapture, true);
      host.removeEventListener("pointercancel", onPointerUpCapture, true);
    };
  }, [excalidrawAPI]);

  function updateStylus(patch: Partial<StylusInkPrefs>) {
    const next = saveStylusPrefs(patch);
    setStylusPrefs(next);
  }

  // Live-sync external whiteboard updates (e.g. Muse / Gemini drawing via MCP)
  // straight into the open canvas without reloading the page.
  useEffect(() => {
    if (!excalidrawAPI) return;
    if (!initialContent || initialContent === lastEmittedRef.current) return;
    const saved = parseScene(initialContent);
    if (!saved) return;
    const incomingSig = sceneSignature(
      saved.elements,
      resolveInitialBackground(saved.appState?.viewBackgroundColor),
      saved.appState?.gridSize,
    );
    if (incomingSig === lastSignatureRef.current) {
      lastEmittedRef.current = initialContent;
      return;
    }
    lastSignatureRef.current = incomingSig;
    lastEmittedRef.current = initialContent;
    if (saved.files && Object.keys(saved.files).length > 0) {
      excalidrawAPI.addFiles(Object.values(saved.files));
    }
    const nextAppState: { viewBackgroundColor: string; gridSize?: number } = {
      viewBackgroundColor: resolveInitialBackground(
        saved.appState?.viewBackgroundColor,
      ),
    };
    if (typeof saved.appState?.gridSize === "number") {
      nextAppState.gridSize = saved.appState.gridSize;
    }
    excalidrawAPI.updateScene({
      elements: saved.elements,
      appState: saved.appState
        ? (nextAppState as Partial<AppState> as never)
        : undefined,
    });
  }, [excalidrawAPI, initialContent]);

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setTheme(currentColorScheme());
    });
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onPageHide = () => flushPending();
    window.addEventListener("beforeunload", onPageHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("beforeunload", onPageHide);
      window.removeEventListener("pagehide", onPageHide);
      flushPending();
    };
  }, [flushPending]);

  const handleChange = useCallback(
    (
      elements: SceneElements,
      appState: Partial<SceneAppState>,
      files: SceneFiles,
    ) => {
      // Do not silently overwrite a legacy tldraw snapshot until user dismisses or downloads it.
      if (legacySnapshot && elements.length === 0) return;

      const fileCount = Object.keys(files ?? {}).length;
      const sig = `${sceneSignature(
        elements,
        appState.viewBackgroundColor,
        appState.gridSize,
      )}#${fileCount}`;
      if (sig === lastSignatureRef.current) return;
      lastSignatureRef.current = sig;

      const payload: StoredScene = {
        engine: "excalidraw",
        elements,
        appState: {
          viewBackgroundColor: appState.viewBackgroundColor,
          gridSize: appState.gridSize ?? null,
        },
        ...(fileCount > 0 ? { files } : {}),
      };
      pendingPayloadRef.current = JSON.stringify(payload);

      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(flushPending, SAVE_DEBOUNCE_MS);
    },
    [flushPending, legacySnapshot],
  );

  function downloadLegacyBackup() {
    if (!legacySnapshot) return;
    const blob = new Blob([legacySnapshot], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "marginalia-legacy-whiteboard.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  // `isolation: isolate` creates a stacking context with z-index 0 so
  // Excalidraw's floating panels/menus can't escape and cover app dialogs.
  return (
    <div
      ref={hostRef}
      className="whiteboard-host relative isolate h-full w-full"
      style={stylusPrefs.penOnlyDrawing ? { touchAction: "none" } : undefined}
      data-testid="whiteboard-canvas"
    >
      {/* Windows Ink / Stylus floating pill (hidden on phone touch screens unless a pen is detected) */}
      {(!isMobile || stylusDetected) && (
        <div className="absolute bottom-3 right-3 z-20 flex flex-col items-end gap-1.5">
          {stylusMenuOpen && (
            <div className="w-60 rounded-lg border border-rule bg-paper/95 p-3 text-xs text-ink shadow-md backdrop-blur">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-3">
                  Windows Ink &amp; Stylus
                </span>
                {stylusDetected && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9.5px] text-emerald-700 dark:text-emerald-400">
                    Pen active
                  </span>
                )}
              </div>
              <div className="space-y-2">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-ink-2">Auto-draw on pen touch</span>
                  <input
                    type="checkbox"
                    checked={stylusPrefs.autoFreedrawOnPen}
                    onChange={(e) =>
                      updateStylus({ autoFreedrawOnPen: e.target.checked })
                    }
                    className="accent-accent"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-ink-2">Tail / barrel eraser</span>
                  <input
                    type="checkbox"
                    checked={stylusPrefs.tailEraserEnabled}
                    onChange={(e) =>
                      updateStylus({ tailEraserEnabled: e.target.checked })
                    }
                    className="accent-accent"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-ink-2">Palm rejection (pen only)</span>
                  <input
                    type="checkbox"
                    checked={stylusPrefs.penOnlyDrawing}
                    onChange={(e) =>
                      updateStylus({ penOnlyDrawing: e.target.checked })
                    }
                    className="accent-accent"
                  />
                </label>
              </div>
            </div>
          )}
          <div className="flex items-center gap-1 rounded-lg border border-rule bg-paper/90 p-1 shadow-sm backdrop-blur">
            <button
              type="button"
              onClick={() =>
                updateStylus({ penOnlyDrawing: !stylusPrefs.penOnlyDrawing })
              }
              title="Toggle Palm Rejection (ignore finger touches while drawing with a stylus)"
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 font-mono text-[10px] transition-colors ${
                stylusPrefs.penOnlyDrawing
                  ? "bg-accent text-paper"
                  : "text-ink-3 hover:bg-paper-2 hover:text-ink"
              }`}
            >
              <Hand size={11} />
              {stylusPrefs.penOnlyDrawing ? "Pen-only ON" : "Palm"}
            </button>
            <button
              type="button"
              onClick={() => setStylusMenuOpen((v) => !v)}
              title="Windows Ink & Stylus settings"
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 font-mono text-[10px] transition-colors ${
                stylusMenuOpen || stylusDetected
                  ? "bg-paper-2 text-ink"
                  : "text-ink-3 hover:bg-paper-2 hover:text-ink"
              }`}
            >
              <PenTool size={11} />
              Ink
            </button>
          </div>
        </div>
      )}

      {legacySnapshot && (
        <div className="absolute left-3 right-3 top-3 z-20 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-paper px-3 py-2 text-xs text-ink shadow-sm">
          <span>
            This whiteboard contains a legacy snapshot format. Download a backup
            before replacing it.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadLegacyBackup}
              className="rounded border border-rule px-2 py-1 font-medium hover:bg-paper-2"
            >
              Download JSON
            </button>
            <button
              type="button"
              onClick={() => setLegacySnapshot(null)}
              className="rounded bg-ink px-2 py-1 font-medium text-paper"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      <Excalidraw
        excalidrawAPI={(api) => setExcalidrawAPI(api)}
        theme={theme}
        initialData={initialData}
        onChange={handleChange}
        UIOptions={{
          canvasActions: {
            saveAsImage: true,
            export: { saveFileToDisk: true },
            loadScene: true,
            clearCanvas: true,
            toggleTheme: false,
          },
        }}
      />
    </div>
  );
}
