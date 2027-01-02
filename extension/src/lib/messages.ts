// Message types sent between content script ↔ background ↔ popup/sidepanel

export type ExtMessage =
  | { type: "SAVE_HIGHLIGHT"; payload: SaveHighlightPayload }
  | { type: "UPDATE_HIGHLIGHT"; payload: UpdateHighlightPayload }
  | { type: "DELETE_HIGHLIGHT"; payload: { id: string } }
  | { type: "LIST_FOR_URL"; payload: { url: string } }
  | { type: "LIST_ALL_HIGHLIGHTS" }
  | { type: "LIST_COLLECTIONS" }
  | { type: "CREATE_COLLECTION"; payload: { name: string } }
  | { type: "GET_USAGE" }
  | { type: "OPEN_SIDE_PANEL"; payload?: { tabId?: number; windowId?: number } }
  | { type: "EXCHANGE_PAIRING_CODE"; payload: { code: string } }
  | { type: "GET_AUTH_STATUS" }
  | { type: "GET_SETTINGS" }
  | { type: "GET_COLORS" }
  | { type: "SET_HIGHLIGHTING_ENABLED"; payload: { enabled: boolean } }
  | { type: "FETCH_LINK_META"; payload: { url: string } }
  | { type: "LIST_TODOS" }
  | { type: "CREATE_TODO"; payload: CreateTodoPayload }
  | { type: "UPDATE_TODO"; payload: UpdateTodoPayload }
  | { type: "DELETE_TODO"; payload: { id: string } }
  | { type: "REORDER_TODOS"; payload: { ids: string[] } }
  | { type: "LIST_NOTES" }
  | { type: "CREATE_NOTE"; payload: CreateNotePayload }
  | { type: "UPDATE_NOTE"; payload: UpdateNotePayload }
  | { type: "DELETE_NOTE"; payload: { id: string } }
  | { type: "GET_POMODORO"; payload?: { todayKey?: string } }
  | {
      type: "POMODORO_ACTION";
      payload: {
        action: "start" | "pause" | "resume" | "reset" | "skip";
        phase?: "work" | "rest";
        tzOffsetMinutes?: number;
      };
    }
  | { type: "LIST_FLASHCARD_DECKS" }
  | { type: "CREATE_FLASHCARD_DECK"; payload: { name: string } }
  | { type: "CREATE_FLASHCARD"; payload: CreateFlashcardPayload }
  | { type: "ASK_PAGE"; payload: AskPagePayload }
  | { type: "SIGN_OUT" };

export interface RemotePomodoroState {
  phase: "work" | "rest";
  status: "idle" | "running" | "paused";
  workMinutes: number;
  restMinutes: number;
  endsAt?: number;
  remainingMs?: number;
  timerVersion: number;
  completedToday: number;
  minutesToday: number;
  syncedAt?: number;
}

// Sent from popup/sidepanel to content script via chrome.tabs.sendMessage
export type TabMessage =
  | { type: "SCROLL_TO_HIGHLIGHT"; payload: { id: string } }
  | { type: "DELETE_HIGHLIGHT_MARK"; payload: { id: string } }
  | { type: "HIGHLIGHTING_TOGGLED"; payload: { enabled: boolean } }
  | { type: "GET_YOUTUBE_CLIP_CONTEXT" }
  | { type: "SHOW_YOUTUBE_CLIP_TRIMMER" }
  | { type: "GET_PAGE_CONTEXT" };

export interface SaveHighlightPayload {
  url: string;
  title: string;
  author?: string;
  text: string;
  textContext?: string;
  anchorPrefix?: string;
  anchorSuffix?: string;
  anchorStart?: number;
  anchorEnd?: number;
  color: string;
  note?: string;
  collectionIds?: string[];
  tags?: string[];
  sourceType?: "web" | "youtube";
  youtubeVideoId?: string;
  clipStart?: number;
  clipEnd?: number;
  youtubeChannelTitle?: string;
  transcript?: string;
}

export interface UpdateHighlightPayload {
  id: string;
  color?: string;
  note?: string;
  tags?: string[];
  collectionIds?: string[];
}

export type TodoRecurrence = "daily" | "weekly" | "monthly";

export interface RemoteTodo {
  _id: string;
  text: string;
  done: boolean;
  link?: string;
  linkTitle?: string;
  dueAt?: number;
  recurrence?: TodoRecurrence;
  completedAt?: number;
  order: number;
  createdAt: number;
}

export interface CreateTodoPayload {
  text: string;
  link?: string;
  linkTitle?: string;
  dueAt?: number;
  recurrence?: TodoRecurrence;
}

export interface UpdateTodoPayload {
  id: string;
  text?: string;
  done?: boolean;
  link?: string | null;
  linkTitle?: string | null;
  dueAt?: number | null;
  recurrence?: TodoRecurrence | null;
  completedAt?: number | null;
}

export type NoteType = "note" | "whiteboard";

export interface RemoteNote {
  _id: string;
  title: string;
  content: string;
  type?: NoteType;
  collectionId?: string;
  starred?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CreateNotePayload {
  title?: string;
  content?: string;
  type?: NoteType;
  collectionId?: string;
}

export interface UpdateNotePayload {
  id: string;
  title?: string;
  content?: string;
}

export interface FlashcardDeckSummary {
  _id: string;
  name: string;
  description?: string;
}

export interface CreateFlashcardPayload {
  deckId: string;
  kind: "basic" | "cloze";
  front: string;
  back?: string;
  sourceHighlightId?: string;
  tags?: string[];
}

export interface PageContextSnapshot {
  url: string;
  title: string;
  text: string;
  selection: string;
  isYouTube: boolean;
  currentTimeSeconds?: number;
}

export interface AskPagePayload {
  prompt: string;
  pageUrl?: string;
  pageTitle?: string;
  pageText?: string;
  highlights?: Array<{ text: string; note?: string }>;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}

import type { AppErrorCode } from "./errors";

export type ExtResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; errorCode?: AppErrorCode };
