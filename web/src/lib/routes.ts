import type { Id } from "../../../convex/_generated/dataModel";

export type ActiveCollection =
  | Id<"collections">
  | "inbox"
  | "all"
  | "notes"
  | "custom-notes";

export type ParsedDashboardRoute = {
  activeCollectionId: ActiveCollection;
  activeTag: string | null;
  activeDomain: string | null;
  selectedHighlightId: Id<"highlights"> | null;
  selectedNoteId: Id<"notes"> | null;
  lastSelectedKind: "highlight" | "note";
};

export function collectionPath(id: ActiveCollection): string {
  if (id === "inbox") return "/inbox";
  if (id === "all") return "/highlights";
  if (id === "notes") return "/with-notes";
  if (id === "custom-notes") return "/notes";
  return `/collections/${encodeURIComponent(id)}`;
}

export function notePath(
  noteId: Id<"notes">,
  collectionId?: ActiveCollection,
): string {
  if (
    collectionId &&
    !["inbox", "all", "notes", "custom-notes"].includes(collectionId)
  ) {
    return `/collections/${encodeURIComponent(collectionId)}/notes/${encodeURIComponent(noteId)}`;
  }
  return `/notes/${encodeURIComponent(noteId)}`;
}

export function highlightPath(
  highlightId: Id<"highlights">,
  opts?: {
    collectionId?: ActiveCollection;
    tag?: string | null;
    domain?: string | null;
  },
): string {
  if (opts?.domain) {
    return `/domains/${encodeURIComponent(opts.domain)}/${encodeURIComponent(highlightId)}`;
  }
  if (opts?.tag) {
    return `/tags/${encodeURIComponent(opts.tag)}/${encodeURIComponent(highlightId)}`;
  }
  const col = opts?.collectionId ?? "all";
  if (col === "inbox") return `/inbox/${encodeURIComponent(highlightId)}`;
  if (col === "notes") return `/with-notes/${encodeURIComponent(highlightId)}`;
  if (col === "all" || col === "custom-notes") {
    return `/highlights/${encodeURIComponent(highlightId)}`;
  }
  return `/collections/${encodeURIComponent(col)}/highlights/${encodeURIComponent(highlightId)}`;
}

export function tagPath(tag: string): string {
  return `/tags/${encodeURIComponent(tag)}`;
}

export function domainPath(domain: string): string {
  return `/domains/${encodeURIComponent(domain)}`;
}

export function parseDashboardPath(pathname: string): ParsedDashboardRoute {
  const parts = pathname
    .split("/")
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });

  const base: ParsedDashboardRoute = {
    activeCollectionId: "custom-notes",
    activeTag: null,
    activeDomain: null,
    selectedHighlightId: null,
    selectedNoteId: null,
    lastSelectedKind: "note",
  };

  if (parts.length === 0) {
    return base;
  }

  if (parts[0] === "inbox") {
    return {
      ...base,
      activeCollectionId: "inbox",
      lastSelectedKind: "highlight",
      selectedHighlightId: (parts[1] as Id<"highlights">) ?? null,
    };
  }

  if (parts[0] === "highlights") {
    return {
      ...base,
      activeCollectionId: "all",
      lastSelectedKind: "highlight",
      selectedHighlightId: (parts[1] as Id<"highlights">) ?? null,
    };
  }

  if (parts[0] === "with-notes") {
    return {
      ...base,
      activeCollectionId: "notes",
      lastSelectedKind: "highlight",
      selectedHighlightId: (parts[1] as Id<"highlights">) ?? null,
    };
  }

  if (parts[0] === "notes") {
    const noteId = (parts[1] as Id<"notes">) ?? null;
    return {
      ...base,
      activeCollectionId: "custom-notes",
      selectedNoteId: noteId,
      lastSelectedKind: "note",
    };
  }

  if (parts[0] === "collections" && parts[1]) {
    const collectionId = parts[1] as Id<"collections">;
    if (parts[2] === "notes" && parts[3]) {
      return {
        ...base,
        activeCollectionId: collectionId,
        selectedNoteId: parts[3] as Id<"notes">,
        lastSelectedKind: "note",
      };
    }
    if (parts[2] === "highlights" && parts[3]) {
      return {
        ...base,
        activeCollectionId: collectionId,
        selectedHighlightId: parts[3] as Id<"highlights">,
        lastSelectedKind: "highlight",
      };
    }
    return {
      ...base,
      activeCollectionId: collectionId,
    };
  }

  if (parts[0] === "tags" && parts[1]) {
    return {
      ...base,
      activeCollectionId: "all",
      activeTag: parts[1],
      lastSelectedKind: "highlight",
      selectedHighlightId: (parts[2] as Id<"highlights">) ?? null,
    };
  }

  if (parts[0] === "domains" && parts[1]) {
    return {
      ...base,
      activeCollectionId: "all",
      activeDomain: parts[1],
      lastSelectedKind: "highlight",
      selectedHighlightId: (parts[2] as Id<"highlights">) ?? null,
    };
  }

  return base;
}
