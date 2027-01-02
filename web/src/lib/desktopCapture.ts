import type { ForegroundAppInfo } from "@/lib/desktop";

/**
 * Converts an app name into a safe lowercase URL/tag slug.
 */
export function slugifyAppName(appName: string): string {
  const slug = appName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "desktop";
}

/**
 * Produces a deterministic, `assertSafeHttpUrl`-compliant source URL for
 * highlights captured from native Windows applications.
 */
export function buildDesktopSourceUrl(appName: string): string {
  return `https://desktop.marginalia.app/${slugifyAppName(appName)}`;
}

/**
 * Builds clean, deduplicated tags for a desktop highlight or OCR capture.
 */
export function buildDesktopCaptureTags(
  source: Pick<ForegroundAppInfo, "appName">,
  mode: "highlight" | "ocr",
  extraTags: string[] = [],
): string[] {
  const raw = [
    "desktop",
    ...(mode === "ocr" ? ["ocr"] : []),
    slugifyAppName(source.appName),
    ...extraTags,
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw) {
    const clean = t.trim().toLowerCase().replace(/^#+/, "");
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/**
 * Formats a captured highlight or OCR snippet into clean Markdown suitable for
 * converting into a Marginalia Lexical note.
 */
export function buildCaptureNoteMarkdown(
  text: string,
  source: Pick<ForegroundAppInfo, "appName" | "windowTitle">,
  mode: "highlight" | "ocr",
  annotation?: string,
): string {
  const cleanText = text.trim();
  const cleanNote = annotation?.trim();
  const label = mode === "ocr" ? "Screen OCR" : "Desktop capture";
  const sourceLine =
    source.windowTitle && source.windowTitle !== source.appName
      ? `*${label} from **${source.appName}** — ${source.windowTitle}*`
      : `*${label} from **${source.appName}***`;

  const blocks = [cleanText, sourceLine];
  if (cleanNote) {
    blocks.push(`**Note:** ${cleanNote}`);
  }
  return blocks.filter(Boolean).join("\n\n");
}

/**
 * Maps a CSS-pixel drag rectangle on the fullscreen snip overlay to physical
 * screenshot pixel coordinates for cropping and native Windows OCR.
 */
export function normalizeSnipRect(params: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  displayWidth: number;
  displayHeight: number;
  imageWidth: number;
  imageHeight: number;
}): { x: number; y: number; width: number; height: number } | null {
  const {
    startX,
    startY,
    endX,
    endY,
    displayWidth,
    displayHeight,
    imageWidth,
    imageHeight,
  } = params;
  if (
    displayWidth <= 0 ||
    displayHeight <= 0 ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    return null;
  }

  const left = Math.max(0, Math.min(startX, endX));
  const top = Math.max(0, Math.min(startY, endY));
  const right = Math.min(displayWidth, Math.max(startX, endX));
  const bottom = Math.min(displayHeight, Math.max(startY, endY));

  const scaleX = imageWidth / displayWidth;
  const scaleY = imageHeight / displayHeight;

  const x = Math.max(0, Math.min(imageWidth - 1, Math.round(left * scaleX)));
  const y = Math.max(0, Math.min(imageHeight - 1, Math.round(top * scaleY)));
  const width = Math.min(imageWidth - x, Math.round((right - left) * scaleX));
  const height = Math.min(imageHeight - y, Math.round((bottom - top) * scaleY));

  if (width < 4 || height < 4) return null;
  return { x, y, width, height };
}
