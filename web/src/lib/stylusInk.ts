export interface StylusInkPrefs {
  autoFreedrawOnPen: boolean;
  penOnlyDrawing: boolean;
  tailEraserEnabled: boolean;
}

export const STYLUS_PREFS_KEY = "marginalia.desktop.stylusInk.v1";

export const DEFAULT_STYLUS_PREFS: StylusInkPrefs = {
  autoFreedrawOnPen: true,
  penOnlyDrawing: false,
  tailEraserEnabled: true,
};

export function readStylusPrefs(): StylusInkPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_STYLUS_PREFS };
  try {
    const raw = window.localStorage.getItem(STYLUS_PREFS_KEY);
    if (!raw) return { ...DEFAULT_STYLUS_PREFS };
    const parsed = JSON.parse(raw) as Partial<StylusInkPrefs>;
    return {
      autoFreedrawOnPen:
        typeof parsed.autoFreedrawOnPen === "boolean"
          ? parsed.autoFreedrawOnPen
          : DEFAULT_STYLUS_PREFS.autoFreedrawOnPen,
      penOnlyDrawing:
        typeof parsed.penOnlyDrawing === "boolean"
          ? parsed.penOnlyDrawing
          : DEFAULT_STYLUS_PREFS.penOnlyDrawing,
      tailEraserEnabled:
        typeof parsed.tailEraserEnabled === "boolean"
          ? parsed.tailEraserEnabled
          : DEFAULT_STYLUS_PREFS.tailEraserEnabled,
    };
  } catch {
    return { ...DEFAULT_STYLUS_PREFS };
  }
}

export function saveStylusPrefs(
  patch: Partial<StylusInkPrefs>,
): StylusInkPrefs {
  const next: StylusInkPrefs = {
    ...readStylusPrefs(),
    ...patch,
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STYLUS_PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export interface PointerLikeEvent {
  pointerType: string;
  buttons: number;
  button: number;
}

/**
 * Windows Ink / Wacom / Surface Pen tail eraser or barrel eraser button reports
 * `pointerType === "pen"` with `button === 5` or the 0x20 bit (`buttons & 32`).
 */
export function isStylusEraserEvent(event: PointerLikeEvent): boolean {
  return (
    event.pointerType === "pen" &&
    (event.button === 5 || (event.buttons & 32) !== 0)
  );
}

/**
 * When Palm Rejection (pen-only drawing) is enabled, block finger touch drawing
 * events on the whiteboard canvas while letting pen and mouse events pass through.
 */
export function shouldBlockTouchForPalmRejection(
  event: Pick<PointerLikeEvent, "pointerType">,
  prefs: StylusInkPrefs,
): boolean {
  return prefs.penOnlyDrawing && event.pointerType === "touch";
}

export interface StylusToolDecision {
  nextTool: "eraser" | "freedraw" | null;
  restoreToolOnUp: string | null;
}

/**
 * Computes whether a pen `pointerdown` should automatically switch Excalidraw's
 * active tool (tail eraser → eraser, normal pen tip on selection/hand → freedraw).
 */
export function decideStylusToolOnPointerDown(
  event: PointerLikeEvent,
  currentTool: string | undefined,
  prefs: StylusInkPrefs,
): StylusToolDecision {
  if (event.pointerType !== "pen") {
    return { nextTool: null, restoreToolOnUp: null };
  }

  if (prefs.tailEraserEnabled && isStylusEraserEvent(event)) {
    return {
      nextTool: "eraser",
      restoreToolOnUp:
        currentTool && currentTool !== "eraser" ? currentTool : "freedraw",
    };
  }

  if (
    prefs.autoFreedrawOnPen &&
    (!currentTool || currentTool === "selection" || currentTool === "hand")
  ) {
    return {
      nextTool: "freedraw",
      restoreToolOnUp: null,
    };
  }

  return { nextTool: null, restoreToolOnUp: null };
}
