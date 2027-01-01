import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type {
  ExcalidrawInitialDataState,
  ExcalidrawImperativeAPI,
  BinaryFiles,
  AppState,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import "@excalidraw/excalidraw/index.css";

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
      className="whiteboard-host relative isolate h-full w-full"
      data-testid="whiteboard-canvas"
    >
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
