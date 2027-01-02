import type { LocalBookFilePayload } from "@/lib/desktop";

const BOOK_MIME_BY_EXT: Record<string, string> = {
  epub: "application/epub+zip",
  txt: "text/plain;charset=utf-8",
  md: "text/markdown;charset=utf-8",
  markdown: "text/markdown;charset=utf-8",
};

export function getBookMimeType(extension: string): string {
  const clean = extension.trim().replace(/^\./, "").toLowerCase();
  return BOOK_MIME_BY_EXT[clean] ?? "application/octet-stream";
}

export function localBookPayloadToFile(payload: LocalBookFilePayload): File {
  const binary = atob(payload.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], payload.fileName, {
    type: getBookMimeType(payload.extension),
  });
}

export function formatWatchFolderLabel(
  folderPath: string | null | undefined,
  maxSegments = 2,
): string {
  const trimmed = (folderPath ?? "").trim();
  if (!trimmed) return "";
  const normalized = trimmed.replace(/\//g, "\\").replace(/\\+$/, "");
  const parts = normalized.split("\\").filter(Boolean);
  if (parts.length <= maxSegments) return normalized;
  return `…\\${parts.slice(-maxSegments).join("\\")}`;
}

export function formatBookSizeMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
