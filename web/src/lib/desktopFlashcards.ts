import { useEffect, useMemo, useState } from "react";
import {
  cacheFlashcardMedia,
  getCachedFlashcardMedia,
  isDesktopApp,
  type CachedMediaItem,
  type LocalApkgFilePayload,
} from "@/lib/desktop";

export const PENDING_APKG_EVENT = "marginalia:desktop-pending-apkg";

let pendingApkgFileQueue: File[] = [];

export function queueDesktopApkgFile(file: File): void {
  pendingApkgFileQueue.push(file);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PENDING_APKG_EVENT));
  }
}

export function consumeDesktopApkgFile(): File | null {
  return pendingApkgFileQueue.shift() ?? null;
}

export function clearPendingDesktopApkgFiles(): void {
  pendingApkgFileQueue = [];
}

export function localApkgPayloadToFile(payload: LocalApkgFilePayload): File {
  const binary = atob(payload.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], payload.fileName, {
    type: "application/octet-stream",
  });
}

export function cachedMediaItemToBlobUrl(item: CachedMediaItem): string {
  const binary = atob(item.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], {
    type: item.mimeType || "application/octet-stream",
  });
  return URL.createObjectURL(blob);
}

export function formatCacheSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function pickDefaultMicroReviewDeckId<
  T extends {
    _id: string;
    newCount: number;
    learningCount: number;
    reviewCount: number;
  },
>(decks: readonly T[], preferredDeckId?: string | null): string | null {
  if (decks.length === 0) return null;
  if (preferredDeckId && decks.some((d) => d._id === preferredDeckId)) {
    return preferredDeckId;
  }
  const due = decks.find(
    (d) => d.learningCount + d.reviewCount + d.newCount > 0,
  );
  return due?._id ?? decks[0]!._id;
}

// In-memory LRU map of cached local Blob URLs so flipping or revisiting cards is 0ms.
const MAX_MEMORY_BLOB_URLS = 250;
const memoryBlobUrlCache = new Map<string, string>();
const diskCacheRequested = new Set<string>();

function normalizeMediaCacheKey(name: string): string {
  return name.trim().normalize("NFC").toLowerCase();
}

function getMemoryBlobUrl(name: string): string | undefined {
  const key = normalizeMediaCacheKey(name);
  const existing = memoryBlobUrlCache.get(key);
  if (existing) {
    // Refresh LRU position
    memoryBlobUrlCache.delete(key);
    memoryBlobUrlCache.set(key, existing);
  }
  return existing;
}

function setMemoryBlobUrl(name: string, blobUrl: string): void {
  const key = normalizeMediaCacheKey(name);
  const existing = memoryBlobUrlCache.get(key);
  if (existing && existing !== blobUrl) {
    URL.revokeObjectURL(existing);
  }
  memoryBlobUrlCache.set(key, blobUrl);
  while (memoryBlobUrlCache.size > MAX_MEMORY_BLOB_URLS) {
    const oldest = memoryBlobUrlCache.keys().next().value;
    if (!oldest) break;
    const oldUrl = memoryBlobUrlCache.get(oldest);
    memoryBlobUrlCache.delete(oldest);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
  }
}

export function resetMemoryFlashcardMediaCache(): void {
  for (const url of memoryBlobUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  memoryBlobUrlCache.clear();
  diskCacheRequested.clear();
}

/**
 * Resolves flashcard media URLs with instant local disk + memory caching on Windows Desktop.
 * - On standard web browsers: returns `remoteUrls` unchanged.
 * - On desktop: serves cached media immediately from memory/disk (0 network round-trips)
 *   and transparently caches newly fetched remote URLs to disk in the background.
 */
export function useCachedFlashcardMedia(
  referencedMedia: readonly string[],
  remoteUrls: Record<string, string> | undefined,
): Record<string, string> {
  const runningInDesktop = isDesktopApp();
  const [localHits, setLocalHits] = useState<Record<string, string>>({});
  const mediaKey = useMemo(
    () => referencedMedia.join("\u0000"),
    [referencedMedia],
  );

  // 1. Check in-memory and Rust disk cache immediately for all referenced media.
  useEffect(() => {
    if (!runningInDesktop) return;
    const names = mediaKey ? mediaKey.split("\u0000") : [];
    if (names.length === 0) {
      setLocalHits({});
      return;
    }

    const immediate: Record<string, string> = {};
    const missingFromMem: string[] = [];

    for (const name of names) {
      const hit = getMemoryBlobUrl(name);
      if (hit) {
        immediate[name] = hit;
      } else {
        missingFromMem.push(name);
      }
    }

    setLocalHits(immediate);
    if (missingFromMem.length === 0) return;

    let cancelled = false;
    void getCachedFlashcardMedia(missingFromMem).then((diskHits) => {
      if (cancelled) return;
      const entries = Object.values(diskHits);
      if (entries.length === 0) return;
      const resolved: Record<string, string> = { ...immediate };
      for (const item of entries) {
        const blobUrl = cachedMediaItemToBlobUrl(item);
        setMemoryBlobUrl(item.filename, blobUrl);
        resolved[item.filename] = blobUrl;
      }
      setLocalHits(resolved);
    });

    return () => {
      cancelled = true;
    };
  }, [mediaKey, runningInDesktop]);

  // 2. Persist any remote URLs that weren't in local disk cache yet (background, non-blocking).
  useEffect(() => {
    if (!runningInDesktop || !remoteUrls) return;
    const toCache: Array<{ filename: string; remoteUrl: string }> = [];
    for (const [filename, url] of Object.entries(remoteUrls)) {
      if (!url) continue;
      if (getMemoryBlobUrl(filename)) continue;
      const key = normalizeMediaCacheKey(filename);
      if (diskCacheRequested.has(key)) continue;
      diskCacheRequested.add(key);
      toCache.push({ filename, remoteUrl: url });
    }
    if (toCache.length === 0) return;
    void cacheFlashcardMedia(toCache).catch(() => {
      for (const item of toCache) {
        diskCacheRequested.delete(normalizeMediaCacheKey(item.filename));
      }
    });
  }, [remoteUrls, runningInDesktop]);

  return useMemo(() => {
    if (!runningInDesktop) return remoteUrls ?? {};
    return {
      ...(remoteUrls ?? {}),
      ...localHits,
    };
  }, [localHits, remoteUrls, runningInDesktop]);
}
