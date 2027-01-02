import { create } from "zustand";
import type { Id } from "../../convex/_generated/dataModel";

type ActiveCollection =
  | Id<"collections">
  | "inbox"
  | "all"
  | "notes"
  | "custom-notes";

export type NotesSort = "created" | "updated" | "alpha";
export type NotesSortDir = "asc" | "desc";
export type SettingsTabId =
  | "appearance"
  | "colors"
  | "shortcuts"
  | "notifications"
  | "voice"
  | "ai"
  | "account";

export type SidePanelTarget =
  | { kind: "home" }
  | { kind: "notes"; noteId?: Id<"notes"> | null }
  | { kind: "whiteboards"; noteId?: Id<"notes"> | null }
  | {
      kind: "highlights";
      filter?: "all" | "inbox" | "annotated";
      highlightId?: Id<"highlights"> | null;
    }
  | { kind: "books"; bookId?: Id<"books"> | null }
  | { kind: "tasks"; tab?: "tasks" | "keep-in-mind" }
  | { kind: "review"; tab?: "anki" | "highlights" }
  | { kind: "archive" }
  | { kind: "ai" }
  | { kind: "browser"; url?: string };

export interface SidePanelTab {
  id: string;
  target: SidePanelTarget;
  title?: string;
  loading?: boolean;
}

let sidePanelTabCounter = 1;
export function createSidePanelTabId(): string {
  sidePanelTabCounter += 1;
  return `t${sidePanelTabCounter}`;
}

export function defaultSidePanelTabTitle(target: SidePanelTarget): string {
  switch (target.kind) {
    case "home":
      return "New Tab";
    case "browser":
      if (target.url) {
        try {
          return new URL(target.url).hostname.replace(/^www\./, "");
        } catch {
          return "Browser";
        }
      }
      return "Browser";
    case "notes":
      return "Notes";
    case "whiteboards":
      return "Whiteboards";
    case "highlights":
      return "Highlights";
    case "books":
      return "Books";
    case "tasks":
      return "Tasks";
    case "review":
      return "Review";
    case "ai":
      return "Ask AI";
    case "archive":
      return "Archive";
  }
}

const INITIAL_SIDE_PANEL_TAB: SidePanelTab = {
  id: "t1",
  target: { kind: "home" },
};

const NOTES_SORT_KEY = "marginalia.notesSort";
const NOTES_SORT_DIR_KEY = "marginalia.notesSortDir";
const SIDE_PANEL_RATIO_KEY = "marginalia.sidePanelRatio";

export function clampSidePanelRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.max(0.26, Math.min(0.74, ratio));
}

function loadSidePanelRatio(): number {
  try {
    const raw = localStorage.getItem(SIDE_PANEL_RATIO_KEY);
    if (!raw) return 0.5;
    return clampSidePanelRatio(Number(raw));
  } catch {
    return 0.5;
  }
}

function defaultDirForSort(sort: NotesSort): NotesSortDir {
  return sort === "alpha" ? "asc" : "desc";
}

function loadNotesSort(): NotesSort {
  try {
    const saved = localStorage.getItem(NOTES_SORT_KEY);
    if (saved === "updated" || saved === "alpha" || saved === "created") {
      return saved;
    }
    return "created";
  } catch {
    return "created";
  }
}

function loadNotesSortDir(sort: NotesSort): NotesSortDir {
  try {
    const saved = localStorage.getItem(NOTES_SORT_DIR_KEY);
    if (saved === "asc" || saved === "desc") {
      return saved;
    }
    return defaultDirForSort(sort);
  } catch {
    return defaultDirForSort(sort);
  }
}

const initialNotesSort = loadNotesSort();

interface AppStore {
  activeCollectionId: ActiveCollection;
  activeTag: string | null;
  activeDomain: string | null;
  selectedHighlightId: Id<"highlights"> | null;
  selectedNoteId: Id<"notes"> | null;
  // Which detail pane to show when both a highlight and a note can be selected
  // in the same view (e.g. a collection that contains both).
  lastSelectedKind: "highlight" | "note";
  commandPaletteOpen: boolean;
  searchQuery: string;
  notesSort: NotesSort;
  notesSortDir: NotesSortDir;
  pricingModalOpen: boolean;
  connectExtensionModalOpen: boolean;
  installDesktopModalOpen: boolean;
  aiDialogOpen: boolean;
  featureAtlasOpen: boolean;
  onboardingOpen: boolean;
  settingsModalOpen: boolean;
  settingsTab: SettingsTabId;
  settingsDirectMobileTab: SettingsTabId | null;
  // Mobile/tablet: the sidebar collapses to an off-canvas drawer.
  sidebarOpen: boolean;
  // Mobile iOS shell flags: hide tab bar during Anki study; open Pomodoro sheet from live pill.
  ankiStudyActive: boolean;
  pomodoroSheetOpen: boolean;
  // Incrementing nonce to manually summon the Margin Bunny from anywhere.
  bunnySummonNonce: number;
  // Web & Desktop resizable multi-tab split-screen side panel state.
  sidePanelOpen: boolean;
  sidePanelFullscreen: boolean;
  sidePanelRatio: number;
  sidePanelTarget: SidePanelTarget;
  sidePanelTabs: SidePanelTab[];
  activeSidePanelTabId: string;
  setActiveCollection: (id: ActiveCollection) => void;
  setActiveTag: (tag: string | null) => void;
  setActiveDomain: (domain: string | null) => void;
  setSelectedHighlight: (id: Id<"highlights"> | null) => void;
  setSelectedNote: (id: Id<"notes"> | null) => void;
  applyRouteState: (state: {
    activeCollectionId: ActiveCollection;
    activeTag: string | null;
    activeDomain: string | null;
    selectedHighlightId: Id<"highlights"> | null;
    selectedNoteId: Id<"notes"> | null;
    lastSelectedKind: "highlight" | "note";
  }) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSearchQuery: (q: string) => void;
  setNotesSort: (sort: NotesSort) => void;
  setNotesSortDir: (dir: NotesSortDir) => void;
  toggleNotesSortDir: () => void;
  setPricingModalOpen: (open: boolean) => void;
  setConnectExtensionModalOpen: (open: boolean) => void;
  setInstallDesktopModalOpen: (open: boolean) => void;
  setAiDialogOpen: (open: boolean) => void;
  setFeatureAtlasOpen: (open: boolean) => void;
  setOnboardingOpen: (open: boolean) => void;
  openSettings: (tab?: SettingsTabId) => void;
  closeSettings: () => void;
  setSettingsTab: (tab: SettingsTabId) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setAnkiStudyActive: (active: boolean) => void;
  setPomodoroSheetOpen: (open: boolean) => void;
  summonBunny: () => void;
  toggleSidePanel: () => void;
  setSidePanelOpen: (open: boolean) => void;
  setSidePanelFullscreen: (fullscreen: boolean) => void;
  toggleSidePanelFullscreen: () => void;
  setSidePanelRatio: (ratio: number) => void;
  setSidePanelTarget: (target: SidePanelTarget) => void;
  openInSidePanel: (target: SidePanelTarget) => void;
  addSidePanelTab: (
    target?: SidePanelTarget,
    opts?: { title?: string; activate?: boolean },
  ) => string;
  closeSidePanelTab: (tabId: string) => void;
  setActiveSidePanelTab: (tabId: string) => void;
  updateSidePanelTabTarget: (
    tabId: string,
    target: SidePanelTarget,
    title?: string,
  ) => void;
  updateSidePanelTabMeta: (
    tabId: string,
    patch: { title?: string; loading?: boolean },
  ) => void;
}

export const useAppStore = create<AppStore>((set) => ({
  activeCollectionId: "custom-notes",
  activeTag: null,
  activeDomain: null,
  selectedHighlightId: null,
  selectedNoteId: null,
  lastSelectedKind: "note",
  commandPaletteOpen: false,
  searchQuery: "",
  notesSort: initialNotesSort,
  notesSortDir: loadNotesSortDir(initialNotesSort),
  pricingModalOpen: false,
  connectExtensionModalOpen: false,
  installDesktopModalOpen: false,
  aiDialogOpen: false,
  featureAtlasOpen: false,
  onboardingOpen: false,
  settingsModalOpen: false,
  settingsTab: "colors",
  settingsDirectMobileTab: null,
  sidebarOpen: false,
  ankiStudyActive: false,
  pomodoroSheetOpen: false,
  bunnySummonNonce: 0,
  sidePanelOpen: false,
  sidePanelFullscreen: false,
  sidePanelRatio: loadSidePanelRatio(),
  sidePanelTarget: { kind: "home" },
  sidePanelTabs: [INITIAL_SIDE_PANEL_TAB],
  activeSidePanelTabId: INITIAL_SIDE_PANEL_TAB.id,
  setActiveCollection: (id) =>
    set({
      activeCollectionId: id,
      activeTag: null,
      activeDomain: null,
      selectedHighlightId: null,
      selectedNoteId: null,
      lastSelectedKind: "highlight",
      // Selecting a destination closes the mobile drawer.
      sidebarOpen: false,
    }),
  setActiveTag: (tag) =>
    set({
      activeTag: tag,
      activeCollectionId: "all",
      activeDomain: null,
      selectedHighlightId: null,
      selectedNoteId: null,
      sidebarOpen: false,
    }),
  setActiveDomain: (domain) =>
    set({
      activeDomain: domain,
      activeTag: null,
      selectedHighlightId: null,
      sidebarOpen: false,
    }),
  setSelectedHighlight: (id) =>
    set(
      id
        ? { selectedHighlightId: id, lastSelectedKind: "highlight" }
        : { selectedHighlightId: id },
    ),
  setSelectedNote: (id) =>
    set(
      id
        ? { selectedNoteId: id, lastSelectedKind: "note" }
        : { selectedNoteId: id },
    ),
  applyRouteState: (next) =>
    set((s) =>
      s.activeCollectionId === next.activeCollectionId &&
      s.activeTag === next.activeTag &&
      s.activeDomain === next.activeDomain &&
      s.selectedHighlightId === next.selectedHighlightId &&
      s.selectedNoteId === next.selectedNoteId &&
      s.lastSelectedKind === next.lastSelectedKind
        ? s
        : { ...next, sidebarOpen: false },
    ),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setNotesSort: (sort) => {
    set((state) => {
      const nextDir =
        state.notesSort === sort
          ? state.notesSortDir === "asc"
            ? "desc"
            : "asc"
          : defaultDirForSort(sort);
      try {
        localStorage.setItem(NOTES_SORT_KEY, sort);
        localStorage.setItem(NOTES_SORT_DIR_KEY, nextDir);
      } catch {
        // Ignore storage failures (private mode, etc.); the in-memory value still applies.
      }
      return { notesSort: sort, notesSortDir: nextDir };
    });
  },
  setNotesSortDir: (dir) => {
    try {
      localStorage.setItem(NOTES_SORT_DIR_KEY, dir);
    } catch {
      // Ignore storage failures (private mode, etc.); the in-memory value still applies.
    }
    set({ notesSortDir: dir });
  },
  toggleNotesSortDir: () => {
    set((state) => {
      const nextDir: NotesSortDir =
        state.notesSortDir === "asc" ? "desc" : "asc";
      try {
        localStorage.setItem(NOTES_SORT_DIR_KEY, nextDir);
      } catch {
        // Ignore storage failures (private mode, etc.); the in-memory value still applies.
      }
      return { notesSortDir: nextDir };
    });
  },
  setPricingModalOpen: (open) => set({ pricingModalOpen: open }),
  setConnectExtensionModalOpen: (open) =>
    set({ connectExtensionModalOpen: open }),
  setInstallDesktopModalOpen: (open) => set({ installDesktopModalOpen: open }),
  setAiDialogOpen: (open) => set({ aiDialogOpen: open }),
  setFeatureAtlasOpen: (open) => set({ featureAtlasOpen: open }),
  setOnboardingOpen: (open) => set({ onboardingOpen: open }),
  openSettings: (tab) =>
    set((s) => ({
      settingsModalOpen: true,
      settingsTab: tab ?? s.settingsTab,
      settingsDirectMobileTab: tab ?? null,
    })),
  closeSettings: () =>
    set({ settingsModalOpen: false, settingsDirectMobileTab: null }),
  setSettingsTab: (tab) => set({ settingsTab: tab }),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setAnkiStudyActive: (active) => set({ ankiStudyActive: active }),
  setPomodoroSheetOpen: (open) => set({ pomodoroSheetOpen: open }),
  summonBunny: () => set((s) => ({ bunnySummonNonce: s.bunnySummonNonce + 1 })),
  toggleSidePanel: () =>
    set((s) => ({
      sidePanelOpen: !s.sidePanelOpen,
      sidePanelFullscreen: !s.sidePanelOpen ? s.sidePanelFullscreen : false,
    })),
  setSidePanelOpen: (open) =>
    set((s) => ({
      sidePanelOpen: open,
      sidePanelFullscreen: open ? s.sidePanelFullscreen : false,
    })),
  setSidePanelFullscreen: (fullscreen) =>
    set({ sidePanelFullscreen: fullscreen }),
  toggleSidePanelFullscreen: () =>
    set((s) => ({ sidePanelFullscreen: !s.sidePanelFullscreen })),
  setSidePanelRatio: (ratio) => {
    const clamped = clampSidePanelRatio(ratio);
    try {
      localStorage.setItem(SIDE_PANEL_RATIO_KEY, String(clamped));
    } catch {
      // Ignore storage write errors.
    }
    set({ sidePanelRatio: clamped });
  },
  setSidePanelTarget: (target) =>
    set((s) => {
      const nextTabs = s.sidePanelTabs.map((t) =>
        t.id === s.activeSidePanelTabId
          ? {
              ...t,
              target,
              title:
                target.kind === "browser" && t.target.kind === "browser"
                  ? t.title
                  : undefined,
              loading:
                target.kind === "browser" && t.target.kind === "browser"
                  ? t.loading
                  : false,
            }
          : t,
      );
      return {
        sidePanelTarget: target,
        sidePanelTabs: nextTabs,
      };
    }),
  openInSidePanel: (target) =>
    set((s) => {
      const activeTab = s.sidePanelTabs.find(
        (t) => t.id === s.activeSidePanelTabId,
      );
      // Reuse a blank "New Tab" home tab; otherwise open a fresh tab so existing work stays intact.
      if (activeTab && activeTab.target.kind === "home") {
        const nextTabs = s.sidePanelTabs.map((t) =>
          t.id === activeTab.id
            ? { ...t, target, title: undefined, loading: false }
            : t,
        );
        return {
          sidePanelOpen: true,
          sidePanelTarget: target,
          sidePanelTabs: nextTabs,
        };
      }
      const id = createSidePanelTabId();
      const newTab: SidePanelTab = { id, target };
      return {
        sidePanelOpen: true,
        sidePanelTarget: target,
        activeSidePanelTabId: id,
        sidePanelTabs: [...s.sidePanelTabs, newTab],
      };
    }),
  addSidePanelTab: (target = { kind: "home" }, opts) => {
    const id = createSidePanelTabId();
    const activate = opts?.activate ?? true;
    const newTab: SidePanelTab = {
      id,
      target,
      ...(opts?.title ? { title: opts.title } : {}),
    };
    set((s) => ({
      sidePanelOpen: true,
      sidePanelTabs: [...s.sidePanelTabs, newTab],
      ...(activate
        ? { activeSidePanelTabId: id, sidePanelTarget: target }
        : {}),
    }));
    return id;
  },
  closeSidePanelTab: (tabId) =>
    set((s) => {
      const idx = s.sidePanelTabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return s;
      const remaining = s.sidePanelTabs.filter((t) => t.id !== tabId);
      if (remaining.length === 0) {
        const freshId = createSidePanelTabId();
        const fresh: SidePanelTab = { id: freshId, target: { kind: "home" } };
        return {
          sidePanelTabs: [fresh],
          activeSidePanelTabId: freshId,
          sidePanelTarget: fresh.target,
        };
      }
      if (s.activeSidePanelTabId !== tabId) {
        return { sidePanelTabs: remaining };
      }
      const nextActive =
        remaining[Math.min(idx, remaining.length - 1)] ?? remaining[0]!;
      return {
        sidePanelTabs: remaining,
        activeSidePanelTabId: nextActive.id,
        sidePanelTarget: nextActive.target,
      };
    }),
  setActiveSidePanelTab: (tabId) =>
    set((s) => {
      const found = s.sidePanelTabs.find((t) => t.id === tabId);
      if (!found) return s;
      return {
        activeSidePanelTabId: found.id,
        sidePanelTarget: found.target,
      };
    }),
  updateSidePanelTabTarget: (tabId, target, title) =>
    set((s) => {
      const nextTabs = s.sidePanelTabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              target,
              title:
                title ??
                (target.kind === "browser" && t.target.kind === "browser"
                  ? t.title
                  : undefined),
              loading:
                target.kind === "browser" && t.target.kind === "browser"
                  ? t.loading
                  : false,
            }
          : t,
      );
      return {
        sidePanelTabs: nextTabs,
        ...(s.activeSidePanelTabId === tabId
          ? { sidePanelTarget: target }
          : {}),
      };
    }),
  updateSidePanelTabMeta: (tabId, patch) =>
    set((s) => ({
      sidePanelTabs: s.sidePanelTabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.loading !== undefined
                ? { loading: patch.loading }
                : {}),
            }
          : t,
      ),
    })),
}));
