import type { OfflineLibrarySnapshot } from "@/lib/desktop";
import { lexicalJsonToMarkdown } from "@/lib/lexicalToMarkdown";
import { noteContentToText } from "../../../convex/noteFormat";

export const OPEN_OFFLINE_LIBRARY_EVENT = "marginalia:open-offline-library";
export const OFFLINE_MIRROR_SYNCED_EVENT = "marginalia:offline-mirror-synced";

export function openOfflineLibraryViewer(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_OFFLINE_LIBRARY_EVENT));
  }
}

export function notifyOfflineMirrorSynced(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_MIRROR_SYNCED_EVENT));
  }
}

export function isDailyBackupDue(
  lastBackupAt: number | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!lastBackupAt) return true;
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  return nowMs - lastBackupAt >= ONE_DAY_MS;
}

export function formatRelativeSyncTime(
  timestampMs: number | null | undefined,
  nowMs = Date.now(),
): string {
  if (!timestampMs) return "Not synced yet";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function buildOfflineLibrarySnapshot(params: {
  userEmail?: string | null;
  highlights: Array<{
    _id: string;
    title: string;
    url: string;
    text: string;
    note?: string;
    color: string;
    tags: string[];
    sourceType?: string;
    createdAt: number;
    updatedAt?: number;
  }>;
  notes: Array<{
    _id: string;
    title: string;
    type?: string;
    content: string;
    createdAt?: number;
    updatedAt?: number;
  }>;
  bookHighlights: Array<{
    _id: string;
    bookId: string;
    bookTitle: string;
    chapterTitle: string;
    text: string;
    note?: string;
    color: string;
    createdAt: number;
  }>;
  todos: Array<{
    _id: string;
    text: string;
    done: boolean;
    dueAt?: number;
    link?: string;
    linkTitle?: string;
    createdAt: number;
  }>;
  collections: Array<{
    _id: string;
    name: string;
  }>;
}): OfflineLibrarySnapshot {
  return {
    userEmail: params.userEmail ?? null,
    highlights: params.highlights.map((h) => ({
      id: h._id,
      title: h.title,
      url: h.url,
      text: h.text,
      note: h.note ?? null,
      color: h.color,
      tags: h.tags ?? [],
      sourceType: h.sourceType ?? null,
      createdAt: h.createdAt,
      updatedAt: h.updatedAt ?? null,
    })),
    notes: params.notes.map((n) => {
      const noteType = n.type ?? "note";
      return {
        id: n._id,
        title: n.title || "Untitled note",
        noteType,
        markdown: lexicalJsonToMarkdown(n.content, noteType),
        plainText: noteContentToText(n.content, noteType),
        createdAt: n.createdAt ?? n.updatedAt ?? 0,
        updatedAt: n.updatedAt ?? n.createdAt ?? 0,
      };
    }),
    bookHighlights: params.bookHighlights.map((bh) => ({
      id: bh._id,
      bookId: bh.bookId,
      bookTitle: bh.bookTitle,
      chapterTitle: bh.chapterTitle,
      text: bh.text,
      note: bh.note ?? null,
      color: bh.color,
      createdAt: bh.createdAt,
    })),
    todos: params.todos.map((t) => ({
      id: t._id,
      text: t.text,
      done: t.done,
      dueAt: t.dueAt ?? null,
      link: t.link ?? null,
      linkTitle: t.linkTitle ?? null,
      createdAt: t.createdAt,
    })),
    collections: params.collections.map((c) => ({
      id: c._id,
      name: c.name,
    })),
  };
}
