export type WhiteboardShapeInput = {
  type:
    | "rectangle"
    | "ellipse"
    | "diamond"
    | "text"
    | "arrow"
    | "line"
    | "freedraw";
  id?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  label?: string;
  fontSize?: number;
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: "solid" | "hachure" | "cross-hatch";
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  roughness?: number;
  opacity?: number;
  from?: [number, number];
  to?: [number, number];
  fromId?: string;
  toId?: string;
  points?: Array<[number, number]>;
};

type ExcalidrawEl = Record<string, unknown>;

type StoredScene = {
  engine: "excalidraw";
  elements: ExcalidrawEl[];
  appState?: {
    viewBackgroundColor?: string;
    gridSize?: number | null;
  };
  files?: Record<string, unknown>;
};

function makeId(prefix = "el"): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}`;
}

function makeSeed(): number {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return arr[0] % 2_000_000_000;
}

function baseProps(
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
  overrides: {
    strokeColor?: string;
    backgroundColor?: string;
    fillStyle?: string;
    strokeWidth?: number;
    strokeStyle?: string;
    roughness?: number;
    opacity?: number;
    roundness?: { type: number; value?: number } | null;
  } = {},
): ExcalidrawEl {
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: overrides.strokeColor ?? "#1e1b18",
    backgroundColor: overrides.backgroundColor ?? "transparent",
    fillStyle: overrides.fillStyle ?? "solid",
    strokeWidth: overrides.strokeWidth ?? 2,
    strokeStyle: overrides.strokeStyle ?? "solid",
    roughness: overrides.roughness ?? 1,
    opacity: overrides.opacity ?? 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: overrides.roundness ?? null,
    seed: makeSeed(),
    version: 1,
    versionNonce: makeSeed(),
    isDeleted: false,
    boundElements: [],
    updated: Date.now(),
    link: null,
    locked: false,
  };
}

function estimateTextBox(
  text: string,
  fontSize: number,
): { width: number; height: number } {
  const lines = text.split("\n");
  const maxLen = Math.max(1, ...lines.map((l) => l.length));
  return {
    width: Math.max(20, Math.round(maxLen * fontSize * 0.58)),
    height: Math.max(
      fontSize * 1.25,
      Math.round(lines.length * fontSize * 1.3),
    ),
  };
}

function makeTextElement(opts: {
  id?: string;
  text: string;
  x: number;
  y: number;
  fontSize?: number;
  strokeColor?: string;
  containerId?: string | null;
  textAlign?: "left" | "center" | "right";
  verticalAlign?: "top" | "middle";
  maxWidth?: number;
}): ExcalidrawEl {
  const fontSize = opts.fontSize ?? 18;
  const est = estimateTextBox(opts.text, fontSize);
  const width = opts.maxWidth ? Math.min(est.width, opts.maxWidth) : est.width;
  return {
    ...baseProps(
      opts.id ?? makeId("txt"),
      "text",
      opts.x,
      opts.y,
      width,
      est.height,
      {
        strokeColor: opts.strokeColor ?? "#1e1b18",
        backgroundColor: "transparent",
        roughness: 0,
      },
    ),
    text: opts.text,
    originalText: opts.text,
    fontSize,
    fontFamily: 5, // Excalifont (Excalidraw default hand-drawn font)
    textAlign: opts.textAlign ?? (opts.containerId ? "center" : "left"),
    verticalAlign: opts.verticalAlign ?? (opts.containerId ? "middle" : "top"),
    containerId: opts.containerId ?? null,
    autoResize: true,
    lineHeight: 1.25,
  };
}

export function parseWhiteboardScene(raw: string): StoredScene {
  if (!raw) {
    return {
      engine: "excalidraw",
      elements: [],
      appState: { viewBackgroundColor: "transparent", gridSize: null },
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredScene>;
    if (Array.isArray(parsed.elements)) {
      return {
        engine: "excalidraw",
        elements: parsed.elements as ExcalidrawEl[],
        appState: parsed.appState ?? {
          viewBackgroundColor: "transparent",
          gridSize: null,
        },
        ...(parsed.files ? { files: parsed.files } : {}),
      };
    }
  } catch {
    // ignore malformed content
  }
  return {
    engine: "excalidraw",
    elements: [],
    appState: { viewBackgroundColor: "transparent", gridSize: null },
  };
}

export function summarizeWhiteboard(raw: string): {
  elementCount: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
  elements: Array<Record<string, unknown>>;
} {
  const scene = parseWhiteboardScene(raw);
  const alive = scene.elements.filter((el) => !el.isDeleted);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of alive) {
    const x = Number(el.x ?? 0);
    const y = Number(el.y ?? 0);
    const w = Number(el.width ?? 0);
    const h = Number(el.height ?? 0);
    minX = Math.min(minX, x, x + w);
    minY = Math.min(minY, y, y + h);
    maxX = Math.max(maxX, x, x + w);
    maxY = Math.max(maxY, y, y + h);
  }

  return {
    elementCount: alive.length,
    bounds: alive.length
      ? {
          minX: Math.round(minX),
          minY: Math.round(minY),
          maxX: Math.round(maxX),
          maxY: Math.round(maxY),
        }
      : null,
    elements: alive
      .filter((el) => !el.containerId) // skip bound child labels; include them on parent
      .map((el) => {
        const childLabel = alive.find((c) => c.containerId === el.id);
        return {
          id: el.id,
          type: el.type,
          x: Math.round(Number(el.x ?? 0)),
          y: Math.round(Number(el.y ?? 0)),
          width: Math.round(Number(el.width ?? 0)),
          height: Math.round(Number(el.height ?? 0)),
          ...(typeof el.text === "string" ? { text: el.text } : {}),
          ...(childLabel && typeof childLabel.text === "string"
            ? { label: childLabel.text }
            : {}),
          strokeColor: el.strokeColor,
          backgroundColor: el.backgroundColor,
        };
      }),
  };
}

function centerOf(el: ExcalidrawEl): {
  cx: number;
  cy: number;
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const x = Number(el.x ?? 0);
  const y = Number(el.y ?? 0);
  const w = Number(el.width ?? 0);
  const h = Number(el.height ?? 0);
  return { cx: x + w / 2, cy: y + h / 2, x, y, w, h };
}

function edgePoint(
  el: ExcalidrawEl,
  targetX: number,
  targetY: number,
): [number, number] {
  const { cx, cy, w, h } = centerOf(el);
  const dx = targetX - cx;
  const dy = targetY - cy;
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return [cx, cy];
  const halfW = Math.max(1, w / 2);
  const halfH = Math.max(1, h / 2);
  const scale = Math.min(
    halfW / Math.max(Math.abs(dx), 0.001),
    halfH / Math.max(Math.abs(dy), 0.001),
  );
  return [Math.round(cx + dx * scale), Math.round(cy + dy * scale)];
}

export function applyShapesToWhiteboard(
  existingRaw: string,
  shapes: WhiteboardShapeInput[],
  mode: "append" | "replace" = "append",
): { serialized: string; createdIds: string[]; totalElements: number } {
  const scene = parseWhiteboardScene(existingRaw);
  const elements: ExcalidrawEl[] =
    mode === "replace" ? [] : [...scene.elements.filter((e) => !e.isDeleted)];

  // Index both existing and newly added shapes by ID so arrows can connect them via fromId/toId
  const byId = new Map<string, ExcalidrawEl>();
  for (const el of elements) {
    if (typeof el.id === "string") byId.set(el.id, el);
  }

  const createdIds: string[] = [];

  // Pass 1: non-connector shapes (rectangle, ellipse, diamond, text, freedraw)
  for (const s of shapes) {
    if (s.type === "arrow" || s.type === "line") continue;

    const id = s.id?.trim() || makeId(s.type.slice(0, 4));

    if (s.type === "text") {
      const content = (s.text ?? s.label ?? "").trim();
      if (!content) continue;
      const textEl = makeTextElement({
        id,
        text: content,
        x: s.x ?? 100,
        y: s.y ?? 100,
        fontSize: s.fontSize ?? 20,
        strokeColor: s.strokeColor ?? "#1e1b18",
      });
      elements.push(textEl);
      byId.set(id, textEl);
      createdIds.push(id);
      continue;
    }

    if (s.type === "freedraw") {
      const pts = s.points?.length ? s.points : [[0, 0]];
      const ox = s.x ?? pts[0][0];
      const oy = s.y ?? pts[0][1];
      const relPts = pts.map(([px, py]) => [px - ox, py - oy]);
      const xs = relPts.map((p) => p[0]);
      const ys = relPts.map((p) => p[1]);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);
      const fdEl: ExcalidrawEl = {
        ...baseProps(
          id,
          "freedraw",
          ox,
          oy,
          Math.max(1, maxX - minX),
          Math.max(1, maxY - minY),
          s,
        ),
        points: relPts,
        pressures: [],
        simulatePressure: true,
        lastCommittedPoint: relPts[relPts.length - 1],
      };
      elements.push(fdEl);
      byId.set(id, fdEl);
      createdIds.push(id);
      continue;
    }

    // rectangle, ellipse, diamond
    const width = s.width ?? 180;
    const height = s.height ?? (s.type === "diamond" ? 110 : 76);
    const x = s.x ?? 100;
    const y = s.y ?? 100;
    const shapeEl = baseProps(id, s.type, x, y, width, height, {
      ...s,
      roundness: s.type === "rectangle" ? { type: 3 } : { type: 2 },
    });

    const labelText = (s.label ?? s.text ?? "").trim();
    if (labelText) {
      const textId = makeId("txt");
      const fontSize = s.fontSize ?? 16;
      const textEst = estimateTextBox(labelText, fontSize);
      const labelEl = makeTextElement({
        id: textId,
        text: labelText,
        x: x + Math.max(8, (width - Math.min(textEst.width, width - 16)) / 2),
        y: y + Math.max(8, (height - textEst.height) / 2),
        fontSize,
        strokeColor: s.strokeColor ?? "#1e1b18",
        containerId: id,
        maxWidth: width - 16,
      });
      shapeEl.boundElements = [{ id: textId, type: "text" }];
      elements.push(shapeEl, labelEl);
    } else {
      elements.push(shapeEl);
    }

    byId.set(id, shapeEl);
    createdIds.push(id);
  }

  // Pass 2: connectors (arrow, line) so they can bind cleanly to IDs created in Pass 1
  for (const s of shapes) {
    if (s.type !== "arrow" && s.type !== "line") continue;

    const id = s.id?.trim() || makeId(s.type === "arrow" ? "arr" : "lin");
    const fromEl = s.fromId ? byId.get(s.fromId) : undefined;
    const toEl = s.toId ? byId.get(s.toId) : undefined;

    let start: [number, number] = s.from ?? [s.x ?? 100, s.y ?? 100];
    let end: [number, number] = s.to ?? [
      start[0] + (s.width ?? 160),
      start[1] + (s.height ?? 0),
    ];

    if (fromEl && toEl) {
      const fc = centerOf(fromEl);
      const tc = centerOf(toEl);
      start = edgePoint(fromEl, tc.cx, tc.cy);
      end = edgePoint(toEl, fc.cx, fc.cy);
    } else if (fromEl) {
      start = edgePoint(fromEl, end[0], end[1]);
    } else if (toEl) {
      end = edgePoint(toEl, start[0], start[1]);
    }

    const dx = end[0] - start[0];
    const dy = end[1] - start[1];

    const connEl: ExcalidrawEl = {
      ...baseProps(id, s.type, start[0], start[1], Math.abs(dx), Math.abs(dy), {
        ...s,
        roundness: { type: 2 },
      }),
      points: [
        [0, 0],
        [dx, dy],
      ],
      lastCommittedPoint: null,
      startBinding: fromEl
        ? { elementId: fromEl.id, focus: 0, gap: 6, fixedPoint: null }
        : null,
      endBinding: toEl
        ? { elementId: toEl.id, focus: 0, gap: 6, fixedPoint: null }
        : null,
      startArrowhead: null,
      endArrowhead: s.type === "arrow" ? "arrow" : null,
      elbowed: false,
    };

    if (fromEl) {
      const be = Array.isArray(fromEl.boundElements)
        ? [...fromEl.boundElements]
        : [];
      be.push({ id, type: s.type });
      fromEl.boundElements = be;
    }
    if (toEl) {
      const be = Array.isArray(toEl.boundElements)
        ? [...toEl.boundElements]
        : [];
      be.push({ id, type: s.type });
      toEl.boundElements = be;
    }

    elements.push(connEl);

    const labelText = (s.label ?? s.text ?? "").trim();
    if (labelText) {
      const textId = makeId("txt");
      const fontSize = s.fontSize ?? 14;
      const est = estimateTextBox(labelText, fontSize);
      const labelEl = makeTextElement({
        id: textId,
        text: labelText,
        x: Math.round(start[0] + dx / 2 - est.width / 2),
        y: Math.round(start[1] + dy / 2 - est.height / 2 - 12),
        fontSize,
        strokeColor: s.strokeColor ?? "#1e1b18",
      });
      elements.push(labelEl);
    }

    byId.set(id, connEl);
    createdIds.push(id);
  }

  const nextScene: StoredScene = {
    engine: "excalidraw",
    elements,
    appState: scene.appState ?? {
      viewBackgroundColor: "transparent",
      gridSize: null,
    },
    ...(scene.files ? { files: scene.files } : {}),
  };

  return {
    serialized: JSON.stringify(nextScene),
    createdIds,
    totalElements: elements.length,
  };
}
