import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type {
  ExcalidrawInitialDataState,
  BinaryFiles,
  AppState,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import "@excalidraw/excalidraw/index.css";

const SAVE_DEBOUNCE_MS = 800;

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

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  const lastSignatureRef = useRef<string>(
    sceneSignature(
      initialData.elements ?? [],
      initialData.appState?.viewBackgroundColor,
      initialData.appState?.gridSize,
    ),
  );

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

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
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  const handleChange = useCallback(
    (
      elements: SceneElements,
      appState: Partial<SceneAppState>,
      files: SceneFiles,
    ) => {
      const sig = sceneSignature(
        elements,
        appState.viewBackgroundColor,
        appState.gridSize,
      );
      if (sig === lastSignatureRef.current) return;
      lastSignatureRef.current = sig;

      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        const payload: StoredScene = {
          engine: "excalidraw",
          elements,
          appState: {
            viewBackgroundColor: appState.viewBackgroundColor,
            gridSize: appState.gridSize ?? null,
          },
          ...(Object.keys(files ?? {}).length > 0 ? { files } : {}),
        };
        onChangeRef.current(JSON.stringify(payload));
      }, SAVE_DEBOUNCE_MS);
    },
    [],
  );

  // `isolation: isolate` creates a stacking context with z-index 0 so
  // Excalidraw's floating panels/menus can't escape and cover app dialogs.
  return (
    <div
      className="whiteboard-host relative isolate h-full w-full"
      data-testid="whiteboard-canvas"
    >
      <Excalidraw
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
