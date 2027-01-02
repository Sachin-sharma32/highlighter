import { ConvexHttpClient } from "convex/browser";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type {
  ExtMessage,
  ExtResponse,
  RemotePomodoroState,
} from "../lib/messages";
import { friendlyErrorMessage, appErrorCode } from "../lib/errors";
import { DASHBOARD_URL } from "../lib/dashboard";
import {
  getToken,
  setToken,
  setUserId,
  clearToken,
  isPaired,
  isHighlightingEnabled,
  setHighlightingEnabled,
} from "../lib/storage";

const CONVEX_URL = import.meta.env.VITE_CONVEX_URL as string;

let client: ConvexHttpClient | null = null;

function getClient(): ConvexHttpClient {
  if (!client) {
    if (!CONVEX_URL) {
      throw new Error("VITE_CONVEX_URL is not configured for this build.");
    }
    client = new ConvexHttpClient(CONVEX_URL);
  }
  return client;
}

const TODO_ALARM_NAME = "marginalia-todo-due-check";
const NOTIFIED_TODOS_KEY = "marginalia.notifiedTodos";
const POMODORO_STORAGE_KEY = "marginalia_pomodoro";

function localTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function clearExtensionBadge() {
  try {
    void chrome.action.setBadgeText({ text: "" });
  } catch {
    // Ignore badge API failures.
  }
}

async function syncPomodoroToStorage(
  todayKey = localTodayKey(),
): Promise<RemotePomodoroState | null> {
  clearExtensionBadge();
  const token = await getToken();
  if (!token) {
    await chrome.storage.local.remove(POMODORO_STORAGE_KEY);
    return null;
  }
  try {
    const c = getClient();
    const state = (await c.query(api.ext.getPomodoro, {
      token,
      todayKey,
    })) as RemotePomodoroState | null;
    if (state) {
      const stamped = { ...state, syncedAt: Date.now() };
      await chrome.storage.local.set({ [POMODORO_STORAGE_KEY]: stamped });
      return stamped;
    }
  } catch {
    // Keep last cached state when offline.
  }
  return null;
}

const TODO_ALARM_PERIOD_MINUTES = 10;

function ensureTodoAlarm() {
  clearExtensionBadge();
  chrome.alarms?.get(TODO_ALARM_NAME, (existing) => {
    if (!existing || existing.periodInMinutes !== TODO_ALARM_PERIOD_MINUTES) {
      chrome.alarms?.create(TODO_ALARM_NAME, {
        periodInMinutes: TODO_ALARM_PERIOD_MINUTES,
      });
    }
  });
}

// Single consolidated alarm handler for Pomodoro sync + due task reminders.
chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === TODO_ALARM_NAME) {
    void syncPomodoroToStorage();
    void checkDueTodoNotifications();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  ensureTodoAlarm();
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: false })
    .catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "marginalia-open-side-panel",
      title: "Open Marginalia Reading Companion",
      contexts: ["action"],
    });
    chrome.contextMenus.create({
      id: "marginalia-toggle-highlighting",
      title: "Toggle highlighting on/off",
      contexts: ["action"],
    });
    chrome.contextMenus.create({
      id: "marginalia-highlight-selection",
      title: "Highlight selection with Marginalia",
      contexts: ["selection"],
    });
    chrome.contextMenus.create({
      id: "marginalia-save-page-note",
      title: "Save page link as Marginalia note",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "marginalia-save-youtube-clip",
      title: "Save Marginalia clip",
      contexts: ["page", "video"],
      documentUrlPatterns: ["*://*.youtube.com/*", "*://youtu.be/*"],
    });
  });
});

chrome.runtime.onStartup.addListener(() => {
  ensureTodoAlarm();
  void checkDueTodoNotifications();
});

async function getNotifiedMap(): Promise<Record<string, number>> {
  const res = await chrome.storage.local.get(NOTIFIED_TODOS_KEY);
  const raw = res[NOTIFIED_TODOS_KEY];
  return raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
}

async function setNotifiedMap(map: Record<string, number>) {
  await chrome.storage.local.set({ [NOTIFIED_TODOS_KEY]: map });
}

async function checkDueTodoNotifications() {
  if (!chrome.notifications?.create) return;
  const token = await getToken();
  if (!token) return;
  try {
    const c = getClient();
    const prefs = await c.query(api.ext.getNotificationSettings, { token });
    if (!prefs?.enabled) return;

    const todos = await c.query(api.ext.listTodos, { token });
    const now = Date.now();
    const notified = await getNotifiedMap();
    let changed = false;

    for (const todo of todos) {
      if (todo.done || typeof todo.dueAt !== "number") continue;
      if (todo.dueAt > now) continue;
      // Deduplicate against server-side Web Push notifications & local cache.
      if (todo.notifiedDueAt === todo.dueAt) continue;
      if (notified[todo._id] === todo.dueAt) continue;

      const notificationId = `todo|${todo._id}|${todo.dueAt}`;
      chrome.notifications.create(notificationId, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: "Marginalia — To-do due",
        message: todo.text,
        contextMessage: todo.linkTitle || undefined,
        priority: 2,
      });

      if (todo.link) {
        await chrome.storage.local.set({
          [`marginalia.notifLink.${notificationId}`]: todo.link,
        });
      }
      notified[todo._id] = todo.dueAt;
      changed = true;
    }

    // Always prune deleted/completed IDs so storage stays tiny.
    const activeIds = new Set(todos.filter((t) => !t.done).map((t) => t._id));
    for (const id of Object.keys(notified)) {
      if (!activeIds.has(id as Id<"todos">)) {
        delete notified[id];
        changed = true;
      }
    }
    if (changed) {
      await setNotifiedMap(notified);
    }
  } catch {
    /* ignore transient network errors */
  }
}

chrome.notifications?.onClosed.addListener((notificationId) => {
  void chrome.storage.local.remove(`marginalia.notifLink.${notificationId}`);
});

chrome.notifications?.onClicked.addListener((notificationId) => {
  void (async () => {
    const key = `marginalia.notifLink.${notificationId}`;
    const res = await chrome.storage.local.get(key);
    const link = typeof res[key] === "string" ? (res[key] as string) : null;
    if (link) await chrome.storage.local.remove(key);
    await chrome.tabs.create({ url: link || `${DASHBOARD_URL}/tasks` });
    chrome.notifications.clear(notificationId);
  })();
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "open-side-panel") {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (tab?.windowId != null) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  } else if (command === "toggle-highlighting") {
    const current = await isHighlightingEnabled();
    await setHighlightingEnabled(!current);
    await broadcastHighlightingToggle(!current);
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (
    info.menuItemId === "marginalia-open-side-panel" &&
    tab?.windowId != null
  ) {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  } else if (info.menuItemId === "marginalia-toggle-highlighting") {
    const current = await isHighlightingEnabled();
    await setHighlightingEnabled(!current);
    await broadcastHighlightingToggle(!current);
  } else if (
    info.menuItemId === "marginalia-save-youtube-clip" &&
    tab?.id != null
  ) {
    try {
      await chrome.tabs.sendMessage(tab.id, {
        type: "SHOW_YOUTUBE_CLIP_TRIMMER",
      });
    } catch {
      /* content script not ready on this page */
    }
  } else if (
    info.menuItemId === "marginalia-highlight-selection" &&
    info.selectionText?.trim() &&
    tab?.url
  ) {
    const token = await getToken();
    if (!token) {
      await chrome.tabs.create({ url: `${DASHBOARD_URL}/?connect=1` });
      return;
    }
    try {
      const c = getClient();
      const id = await c.mutation(api.ext.create, {
        token,
        url: tab.url,
        title: tab.title || tab.url,
        text: info.selectionText.trim(),
        color: "amber",
      });
      chrome.notifications?.create(`hl-${id}`, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: "Marginalia — Highlight saved",
        message: info.selectionText.trim().slice(0, 140),
      });
      if (tab.id != null) {
        void chrome.tabs
          .sendMessage(tab.id, { type: "REPAINT_HIGHLIGHTS" })
          .catch(() => {});
      }
      void chrome.runtime
        .sendMessage({ type: "COMPANION_HIGHLIGHTS_CHANGED" })
        .catch(() => {});
    } catch (err) {
      if (appErrorCode(err) === "INVALID_EXTENSION_SESSION") {
        await clearToken();
      }
      chrome.notifications?.create(`hl-err-${Date.now()}`, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: "Marginalia — Couldn’t save highlight",
        message: friendlyErrorMessage(
          err,
          "Check your connection or plan limit.",
        ),
      });
    }
  } else if (info.menuItemId === "marginalia-save-page-note" && tab?.url) {
    const token = await getToken();
    if (!token) {
      await chrome.tabs.create({ url: `${DASHBOARD_URL}/?connect=1` });
      return;
    }
    try {
      const c = getClient();
      const pageTitle = tab.title || tab.url;
      const content = JSON.stringify({
        root: {
          children: [
            {
              children: [
                {
                  detail: 0,
                  format: 0,
                  mode: "normal",
                  style: "",
                  text: "Source: ",
                  type: "text",
                  version: 1,
                },
                {
                  children: [
                    {
                      detail: 0,
                      format: 0,
                      mode: "normal",
                      style: "",
                      text: pageTitle,
                      type: "text",
                      version: 1,
                    },
                  ],
                  direction: "ltr",
                  format: "",
                  indent: 0,
                  type: "link",
                  version: 1,
                  rel: "noopener noreferrer",
                  target: "_blank",
                  title: null,
                  url: tab.url,
                },
              ],
              direction: "ltr",
              format: "",
              indent: 0,
              type: "paragraph",
              version: 1,
              textFormat: 0,
              textStyle: "",
            },
          ],
          direction: "ltr",
          format: "",
          indent: 0,
          type: "root",
          version: 1,
        },
      });
      await c.mutation(api.ext.createNote, {
        token,
        title: pageTitle,
        content,
        type: "note",
      });
      chrome.notifications?.create(`note-${Date.now()}`, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: "Marginalia — Saved as note",
        message: pageTitle,
      });
    } catch (err) {
      if (appErrorCode(err) === "INVALID_EXTENSION_SESSION") {
        await clearToken();
      }
      chrome.notifications?.create(`note-err-${Date.now()}`, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: "Marginalia — Couldn’t save note",
        message: friendlyErrorMessage(
          err,
          "Check your connection or plan limit.",
        ),
      });
    }
  }
});

async function broadcastHighlightingToggle(enabled: boolean) {
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    if (t.id != null) {
      try {
        await chrome.tabs.sendMessage(t.id, {
          type: "HIGHLIGHTING_TOGGLED",
          payload: { enabled },
        });
      } catch {
        /* tab has no content script — ignore */
      }
    }
  }
}

chrome.runtime.onMessage.addListener(
  (message: ExtMessage, sender, sendResponse: (r: ExtResponse) => void) => {
    handleMessage(message, sender)
      .then(sendResponse)
      .catch((err: unknown) => {
        sendResponse({
          ok: false,
          error: friendlyErrorMessage(err),
          errorCode: appErrorCode(err) ?? undefined,
        });
      });
    return true;
  },
);

async function requireToken(): Promise<string> {
  const token = await getToken();
  if (!token)
    throw new Error("Not paired. Open the extension popup to connect.");
  return token;
}

async function openSidePanel(
  payload: { tabId?: number; windowId?: number } = {},
) {
  if (!chrome.sidePanel?.open) {
    throw new Error("Side panel is not available in this browser.");
  }

  if (payload.tabId != null) {
    await chrome.sidePanel.open({ tabId: payload.tabId });
    return;
  }
  if (payload.windowId != null) {
    await chrome.sidePanel.open({ windowId: payload.windowId });
    return;
  }

  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  if (tab?.windowId != null) {
    await chrome.sidePanel.open({ windowId: tab.windowId });
    return;
  }
  if (tab?.id != null) {
    await chrome.sidePanel.open({ tabId: tab.id });
    return;
  }

  throw new Error("No active browser tab was found for the side panel.");
}

async function handleMessage(
  msg: ExtMessage,
  sender: chrome.runtime.MessageSender,
): Promise<ExtResponse> {
  switch (msg.type) {
    case "GET_AUTH_STATUS": {
      const paired = await isPaired();
      return { ok: true, data: { paired } };
    }

    case "GET_SETTINGS": {
      const enabled = await isHighlightingEnabled();
      return { ok: true, data: { highlightingEnabled: enabled } };
    }

    case "GET_COLORS": {
      try {
        const token = await requireToken();
        const c = getClient();
        const colors = await c.query(api.ext.getColors, { token });
        return { ok: true, data: colors };
      } catch {
        return { ok: true, data: null };
      }
    }

    case "SET_HIGHLIGHTING_ENABLED": {
      await setHighlightingEnabled(msg.payload.enabled);
      await broadcastHighlightingToggle(msg.payload.enabled);
      return { ok: true, data: { highlightingEnabled: msg.payload.enabled } };
    }

    case "EXCHANGE_PAIRING_CODE": {
      try {
        const c = getClient();
        const result = await c.mutation(api.extensionAuth.exchangePairingCode, {
          code: msg.payload.code,
        });
        await setToken(result.token);
        await setUserId(result.userId);
        return { ok: true, data: result };
      } catch (err) {
        return {
          ok: false,
          error: friendlyErrorMessage(
            err,
            "We couldn’t connect right now. Please generate a fresh code and try again.",
          ),
          errorCode: appErrorCode(err) ?? undefined,
        };
      }
    }

    case "SIGN_OUT": {
      const token = await getToken();
      if (token) {
        try {
          const c = getClient();
          await c.mutation(api.ext.signOut, { token });
        } catch {
          /* ignore — token may already be invalid */
        }
      }
      await clearToken();
      // Clear all user-scoped local caches so a subsequent account never inherits them.
      try {
        const allKeys = await chrome.storage.local.get(null);
        const toRemove = Object.keys(allKeys).filter(
          (k) =>
            k === "marginalia_todos" ||
            k === "marginalia_pomodoro" ||
            k === "marginalia.notifiedTodos" ||
            k === "marginalia_last_collection" ||
            k.startsWith("marginalia.notifLink."),
        );
        if (toRemove.length > 0) {
          await chrome.storage.local.remove(toRemove);
        }
      } catch {
        /* ignore storage cleanup errors */
      }
      void chrome.runtime
        .sendMessage({ type: "AUTH_CHANGED", paired: false })
        .catch(() => {});
      void chrome.tabs
        .query({})
        .then((tabs) => {
          for (const tab of tabs) {
            if (tab.id != null) {
              void chrome.tabs
                .sendMessage(tab.id, { type: "AUTH_CHANGED", paired: false })
                .catch(() => {});
            }
          }
        })
        .catch(() => {});
      return { ok: true, data: null };
    }

    case "SAVE_HIGHLIGHT": {
      const token = await requireToken();
      const c = getClient();
      const { collectionIds, tags, ...rest } = msg.payload;
      const id = await c.mutation(api.ext.create, {
        token,
        ...rest,
        tags: tags ?? [],
        collectionIds: collectionIds
          ? (collectionIds as Id<"collections">[])
          : undefined,
      });
      void chrome.runtime
        .sendMessage({ type: "COMPANION_HIGHLIGHTS_CHANGED" })
        .catch(() => {});
      return { ok: true, data: { id } };
    }

    case "UPDATE_HIGHLIGHT": {
      const token = await requireToken();
      const c = getClient();
      const { collectionIds, ...rest } = msg.payload;
      await c.mutation(api.ext.update, {
        token,
        id: rest.id as Id<"highlights">,
        color: rest.color,
        note: rest.note,
        tags: rest.tags,
        collectionIds: collectionIds
          ? (collectionIds as Id<"collections">[])
          : undefined,
      });
      void chrome.runtime
        .sendMessage({ type: "COMPANION_HIGHLIGHTS_CHANGED" })
        .catch(() => {});
      return { ok: true, data: null };
    }

    case "DELETE_HIGHLIGHT": {
      const token = await requireToken();
      const c = getClient();
      await c.mutation(api.ext.remove, {
        token,
        id: msg.payload.id as Id<"highlights">,
      });
      void chrome.runtime
        .sendMessage({ type: "COMPANION_HIGHLIGHTS_CHANGED" })
        .catch(() => {});
      return { ok: true, data: null };
    }

    case "LIST_FOR_URL": {
      const token = await getToken();
      if (!token) return { ok: true, data: [] };
      const c = getClient();
      const highlights = await c.query(api.ext.listByUrl, {
        token,
        url: msg.payload.url,
      });
      return { ok: true, data: highlights };
    }

    case "LIST_ALL_HIGHLIGHTS": {
      const token = await getToken();
      if (!token) return { ok: true, data: [] };
      const c = getClient();
      const highlights = await c.query(api.ext.listAll, { token });
      return { ok: true, data: highlights };
    }

    case "LIST_COLLECTIONS": {
      const token = await getToken();
      if (!token) return { ok: true, data: [] };
      const c = getClient();
      const collections = await c.query(api.ext.listCollections, { token });
      return { ok: true, data: collections };
    }

    case "CREATE_COLLECTION": {
      const token = await requireToken();
      const c = getClient();
      const id = await c.mutation(api.ext.createCollection, {
        token,
        name: msg.payload.name,
      });
      return { ok: true, data: { id } };
    }

    case "GET_USAGE": {
      const token = await getToken();
      if (!token) {
        return {
          ok: true,
          data: { plan: "free", count: 0, limit: 500 },
        };
      }
      const c = getClient();
      const usage = await c.query(api.ext.usage, { token });
      return { ok: true, data: usage };
    }

    case "OPEN_SIDE_PANEL": {
      await openSidePanel({
        tabId: msg.payload?.tabId ?? sender.tab?.id,
        windowId: msg.payload?.windowId ?? sender.tab?.windowId,
      });
      return { ok: true, data: null };
    }

    case "FETCH_LINK_META": {
      const title = await fetchLinkTitle(msg.payload.url);
      return { ok: true, data: { title } };
    }

    case "LIST_TODOS": {
      const token = await getToken();
      if (!token) return { ok: true, data: [] };
      const c = getClient();
      const todos = await c.query(api.ext.listTodos, { token });
      return { ok: true, data: todos };
    }

    case "CREATE_TODO": {
      const token = await requireToken();
      const c = getClient();
      const id = await c.mutation(api.ext.createTodo, {
        token,
        text: msg.payload.text,
        link: msg.payload.link,
        linkTitle: msg.payload.linkTitle,
        dueAt: msg.payload.dueAt,
        recurrence: msg.payload.recurrence,
      });
      return { ok: true, data: { id } };
    }

    case "UPDATE_TODO": {
      const token = await requireToken();
      const c = getClient();
      await c.mutation(api.ext.updateTodo, {
        token,
        id: msg.payload.id as Id<"todos">,
        text: msg.payload.text,
        done: msg.payload.done,
        link: msg.payload.link,
        linkTitle: msg.payload.linkTitle,
        dueAt: msg.payload.dueAt,
        recurrence: msg.payload.recurrence,
        completedAt: msg.payload.completedAt,
      });
      return { ok: true, data: null };
    }

    case "DELETE_TODO": {
      const token = await requireToken();
      const c = getClient();
      await c.mutation(api.ext.removeTodo, {
        token,
        id: msg.payload.id as Id<"todos">,
      });
      return { ok: true, data: null };
    }

    case "REORDER_TODOS": {
      const token = await requireToken();
      const c = getClient();
      await c.mutation(api.ext.reorderTodos, {
        token,
        ids: msg.payload.ids as Id<"todos">[],
      });
      return { ok: true, data: null };
    }

    case "LIST_NOTES": {
      const token = await getToken();
      if (!token) return { ok: true, data: [] };
      const c = getClient();
      const notes = await c.query(api.ext.listNotes, { token });
      return { ok: true, data: notes };
    }

    case "CREATE_NOTE": {
      const token = await requireToken();
      const c = getClient();
      const id = await c.mutation(api.ext.createNote, {
        token,
        title: msg.payload.title,
        content: msg.payload.content,
        type: msg.payload.type,
        collectionId: msg.payload.collectionId as Id<"collections"> | undefined,
      });
      return { ok: true, data: { id } };
    }

    case "UPDATE_NOTE": {
      const token = await requireToken();
      const c = getClient();
      const res = await c.mutation(api.ext.updateNote, {
        token,
        id: msg.payload.id as Id<"notes">,
        title: msg.payload.title,
        content: msg.payload.content,
      });
      return { ok: true, data: res };
    }

    case "DELETE_NOTE": {
      const token = await requireToken();
      const c = getClient();
      await c.mutation(api.ext.removeNote, {
        token,
        id: msg.payload.id as Id<"notes">,
      });
      return { ok: true, data: null };
    }

    case "GET_POMODORO": {
      const state = await syncPomodoroToStorage(msg.payload?.todayKey);
      return { ok: true, data: state };
    }

    case "POMODORO_ACTION": {
      const token = await requireToken();
      const c = getClient();
      await c.mutation(api.ext.pomodoroAction, {
        token,
        action: msg.payload.action,
        phase: msg.payload.phase,
        tzOffsetMinutes: msg.payload.tzOffsetMinutes,
      });
      const updated = await syncPomodoroToStorage();
      return { ok: true, data: updated };
    }

    case "LIST_FLASHCARD_DECKS": {
      const token = await getToken();
      if (!token) return { ok: true, data: [] };
      const c = getClient();
      const decks = await c.query(api.ext.listFlashcardDecks, { token });
      return { ok: true, data: decks };
    }

    case "CREATE_FLASHCARD_DECK": {
      const token = await requireToken();
      const c = getClient();
      const deck = await c.mutation(api.ext.createFlashcardDeck, {
        token,
        name: msg.payload.name,
      });
      return { ok: true, data: deck };
    }

    case "CREATE_FLASHCARD": {
      const token = await requireToken();
      const c = getClient();
      const res = await c.mutation(api.ext.createFlashcardFromHighlight, {
        token,
        deckId: msg.payload.deckId as Id<"flashcardDecks">,
        kind: msg.payload.kind,
        front: msg.payload.front,
        back: msg.payload.back,
        sourceHighlightId: msg.payload.sourceHighlightId as
          | Id<"highlights">
          | undefined,
        tags: msg.payload.tags,
      });
      return { ok: true, data: res };
    }

    case "ASK_PAGE": {
      const token = await requireToken();
      const c = getClient();
      const res = await c.action(api.ext.askPage, {
        token,
        prompt: msg.payload.prompt,
        pageUrl: msg.payload.pageUrl,
        pageTitle: msg.payload.pageTitle,
        pageText: msg.payload.pageText,
        highlights: msg.payload.highlights,
        history: msg.payload.history,
      });
      return { ok: true, data: res };
    }

    default:
      return { ok: false, error: "Unknown message type" };
  }
}

// --- Link title resolution -------------------------------------------------
// Runs in the service worker so it can fetch cross-origin (host_permissions:
// <all_urls>) without the CORS limits a content script would hit.

async function fetchLinkTitle(rawUrl: string): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  // YouTube: oEmbed returns a clean video title without scraping the page.
  const host = url.hostname.replace(/^www\./, "");
  if (
    host === "youtube.com" ||
    host === "youtu.be" ||
    host.endsWith(".youtube.com")
  ) {
    const yt = await fetchYouTubeTitle(rawUrl);
    if (yt) return yt;
  }

  try {
    const res = await fetch(rawUrl, {
      credentials: "omit",
      redirect: "follow",
      headers: { Accept: "text/html,application/xhtml+xml" },
    });
    if (!res.ok) return null;
    const html = await readHead(res);
    return extractTitle(html);
  } catch {
    return null;
  }
}

async function fetchYouTubeTitle(rawUrl: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(rawUrl)}&format=json`,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: unknown };
    return typeof data.title === "string" ? cleanTitle(data.title) : null;
  } catch {
    return null;
  }
}

/** Reads just enough of the response to cover <head> (where titles live). */
async function readHead(res: Response, maxBytes = 200_000): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return res.text();
  const decoder = new TextDecoder();
  let html = "";
  let received = 0;
  try {
    while (received < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
  }
  return html;
}

function extractTitle(html: string): string | null {
  const meta =
    matchMetaContent(html, "og:title") ??
    matchMetaContent(html, "twitter:title");
  if (meta) return meta;

  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (m?.[1]) {
    const t = cleanTitle(decodeEntities(m[1]));
    if (t) return t;
  }
  return null;
}

function matchMetaContent(html: string, key: string): string | null {
  const tag = html.match(
    new RegExp(`<meta[^>]*(?:property|name)=["']${key}["'][^>]*>`, "i"),
  )?.[0];
  if (!tag) return null;
  const content = tag.match(/content=["']([^"']*)["']/i)?.[1];
  if (!content) return null;
  const t = cleanTitle(decodeEntities(content));
  return t || null;
}

function cleanTitle(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, 300);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#0?39;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
      String.fromCodePoint(parseInt(h, 16)),
    );
}
