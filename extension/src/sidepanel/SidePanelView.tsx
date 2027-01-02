import { useCallback, useEffect, useState } from "react";
import {
  ExternalLink,
  Highlighter,
  Loader2,
  NotebookPen,
  RefreshCw,
  Scissors,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  appendHighlightToLexicalJson,
  appendPageLinkToLexicalJson,
  appendTextBlockToLexicalJson,
} from "@/lib/companionContent";
import { DASHBOARD_URL } from "@/lib/dashboard";
import { friendlyErrorMessage } from "@/lib/errors";
import type { PageContextSnapshot } from "@/lib/messages";
import { stripMarginaliaTarget } from "@/lib/urls";
import { getYouTubeVideoId, youtubeWatchUrl } from "@/lib/youtube";
import {
  highlightDisplayText,
  hostnameOf,
  navigateToHighlight,
} from "./helpers";
import {
  HL_BG_CLASS,
  type CaptureScope,
  type Collection,
  type CompanionTab,
  type FlashcardDeck,
  type Highlight,
  type Note,
} from "./types";
import { CaptureTab } from "./components/CaptureTab";
import { PinnedNoteTab } from "./components/PinnedNoteTab";
import { AskPageTab } from "./components/AskPageTab";

const PINNED_NOTE_KEY = "marginalia_companion_pinned_note_id";

const PANEL_ROOT_CLASS =
  "flex h-screen min-h-screen w-full flex-col overflow-hidden bg-paper font-ui";
const BRAND_BADGE_CLASS =
  "flex size-[22px] shrink-0 items-center justify-center rounded-[5px] bg-ink font-display text-[13px] font-medium text-paper ring-[1.5px] ring-accent";
const HEADER_ICON_BUTTON_CLASS = "size-7 shrink-0 rounded p-1";

export default function SidePanel() {
  const [pageHighlights, setPageHighlights] = useState<Highlight[]>([]);
  const [allHighlights, setAllHighlights] = useState<Highlight[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [pinnedNoteId, setPinnedNoteId] = useState<string | null>(null);
  const [unseenNoteAdds, setUnseenNoteAdds] = useState(0);

  const [tabUrl, setTabUrl] = useState("");
  const [tabTitle, setTabTitle] = useState("");
  const [tabId, setTabId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [paired, setPaired] = useState(true);
  const [activeTab, setActiveTab] = useState<CompanionTab>("capture");
  const [captureScope, setCaptureScope] = useState<CaptureScope>("page");
  const [clipError, setClipError] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    void chrome.storage.local
      .get(PINNED_NOTE_KEY)
      .then((res) => {
        const raw = res[PINNED_NOTE_KEY];
        if (typeof raw === "string" && raw) setPinnedNoteId(raw);
      })
      .catch(() => {});
  }, []);

  const refreshDecks = useCallback(async (): Promise<FlashcardDeck[]> => {
    const res = await chrome.runtime.sendMessage({
      type: "LIST_FLASHCARD_DECKS",
    });
    if (res?.ok && Array.isArray(res.data)) {
      const next = res.data as FlashcardDeck[];
      setDecks(next);
      return next;
    }
    return [];
  }, []);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setClipError("");
    setActionError("");
    const authRes = await chrome.runtime.sendMessage({
      type: "GET_AUTH_STATUS",
    });
    if (!authRes?.ok || !authRes.data?.paired) {
      setPaired(false);
      setLoading(false);
      return;
    }
    setPaired(true);

    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    const rawUrl = stripMarginaliaTarget(tab?.url ?? "");
    const videoId = getYouTubeVideoId(rawUrl);
    const url = videoId ? youtubeWatchUrl(videoId) : rawUrl;
    setTabUrl(url);
    setTabTitle(tab?.title ?? "");
    setTabId(tab?.id ?? null);

    const [pageRes, allRes, collectionsRes, notesRes, decksRes] =
      await Promise.all([
        url
          ? chrome.runtime.sendMessage({
              type: "LIST_FOR_URL",
              payload: { url },
            })
          : Promise.resolve({ ok: true, data: [] }),
        chrome.runtime.sendMessage({ type: "LIST_ALL_HIGHLIGHTS" }),
        chrome.runtime.sendMessage({ type: "LIST_COLLECTIONS" }),
        chrome.runtime.sendMessage({ type: "LIST_NOTES" }),
        chrome.runtime.sendMessage({ type: "LIST_FLASHCARD_DECKS" }),
      ]);

    if (pageRes?.ok && Array.isArray(pageRes.data)) {
      setPageHighlights(pageRes.data as Highlight[]);
    }
    if (allRes?.ok && Array.isArray(allRes.data)) {
      setAllHighlights(allRes.data as Highlight[]);
    }
    if (collectionsRes?.ok && Array.isArray(collectionsRes.data)) {
      setCollections(collectionsRes.data as Collection[]);
    }
    if (notesRes?.ok && Array.isArray(notesRes.data)) {
      setNotes(notesRes.data as Note[]);
    }
    if (decksRes?.ok && Array.isArray(decksRes.data)) {
      setDecks(decksRes.data as FlashcardDeck[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Real-time stream: update live when highlights or YouTube clips change anywhere.
  useEffect(() => {
    const handleRuntimeMessage = (message: {
      type?: string;
      paired?: boolean;
    }) => {
      if (
        message?.type === "YOUTUBE_CLIP_SAVED" ||
        message?.type === "COMPANION_HIGHLIGHTS_CHANGED"
      ) {
        void load({ silent: true });
      } else if (message?.type === "AUTH_CHANGED") {
        setPaired(Boolean(message.paired));
        if (message.paired) void load();
      }
    };
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    return () => chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
  }, [load]);

  // Follow active browser tab smoothly as the user reads across tabs.
  useEffect(() => {
    const handleActivated = () => {
      void load({ silent: true });
    };
    const handleUpdated = (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
    ) => {
      if (
        updatedTabId === tabId &&
        (changeInfo.status === "complete" || Boolean(changeInfo.url))
      ) {
        void load({ silent: true });
      }
    };

    chrome.tabs.onActivated.addListener(handleActivated);
    chrome.tabs.onUpdated.addListener(handleUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(handleActivated);
      chrome.tabs.onUpdated.removeListener(handleUpdated);
    };
  }, [load, tabId]);

  function selectPinnedNote(noteId: string) {
    setPinnedNoteId(noteId);
    void chrome.storage.local
      .set({ [PINNED_NOTE_KEY]: noteId })
      .catch(() => {});
  }

  async function ensurePinnedNote(): Promise<Note | null> {
    const textNotes = notes.filter((n) => n.type !== "whiteboard");
    const found =
      textNotes.find((n) => n._id === pinnedNoteId) ?? textNotes[0] ?? null;
    if (found) return found;
    return await createPinnedNote();
  }

  async function createPinnedNote(): Promise<Note | null> {
    setActionError("");
    const title = tabTitle
      ? `Notes — ${tabTitle.slice(0, 60)}`
      : "Reading notes";
    const res = await chrome.runtime.sendMessage({
      type: "CREATE_NOTE",
      payload: { title, content: "", type: "note" },
    });
    if (!res?.ok) {
      throw new Error(res?.error ?? "Could not create note.");
    }
    const now = Date.now();
    const created: Note = {
      _id: res.data.id as string,
      title,
      content: "",
      type: "note",
      createdAt: now,
      updatedAt: now,
    };
    setNotes((prev) => [created, ...prev]);
    selectPinnedNote(created._id);
    return created;
  }

  async function updateNote(
    noteId: string,
    patch: { title?: string; content?: string },
  ) {
    const res = await chrome.runtime.sendMessage({
      type: "UPDATE_NOTE",
      payload: { id: noteId, ...patch },
    });
    if (!res?.ok) {
      throw new Error(res?.error ?? "Could not update note.");
    }
    const updatedAt = (res.data as { updatedAt?: number } | null)?.updatedAt;
    setNotes((prev) =>
      prev.map((n) =>
        n._id === noteId
          ? { ...n, ...patch, ...(updatedAt ? { updatedAt } : {}) }
          : n,
      ),
    );
  }

  async function appendToPinnedNoteWithContent(
    buildNext: (currentContent: string) => string,
  ) {
    setActionError("");
    const target = await ensurePinnedNote();
    if (!target) return;
    const nextContent = buildNext(target.content);
    await updateNote(target._id, { content: nextContent });
    if (activeTab !== "note") {
      setUnseenNoteAdds((n) => n + 1);
    }
  }

  async function handleSendHighlightToNote(h: Highlight) {
    try {
      await appendToPinnedNoteWithContent((current) =>
        appendHighlightToLexicalJson(current, {
          quote: highlightDisplayText(h),
          note: h.note,
          title: h.title || hostnameOf(h.url),
          url: h.url,
          sourceType: h.sourceType,
          youtubeVideoId: h.youtubeVideoId,
          clipStart: h.clipStart,
          clipEnd: h.clipEnd,
        }),
      );
    } catch (err) {
      setActionError(
        friendlyErrorMessage(err, "Couldn’t append highlight to pinned note."),
      );
    }
  }

  async function handleSendAnswerToNote(text: string, heading: string) {
    try {
      await appendToPinnedNoteWithContent((current) =>
        appendTextBlockToLexicalJson(current, text, heading),
      );
    } catch (err) {
      setActionError(
        friendlyErrorMessage(err, "Couldn’t append AI notes to pinned note."),
      );
    }
  }

  async function getActivePageContext(): Promise<PageContextSnapshot | null> {
    if (!tabId) return null;
    try {
      const res = await chrome.tabs.sendMessage(tabId, {
        type: "GET_PAGE_CONTEXT",
      });
      if (res?.ok && res.data) return res.data as PageContextSnapshot;
    } catch {
      /* restricted page */
    }
    return null;
  }

  async function handleAppendPageLink() {
    const ctx = await getActivePageContext();
    const url = ctx?.url || tabUrl;
    if (!url) throw new Error("No webpage URL available.");
    await appendToPinnedNoteWithContent((current) =>
      appendPageLinkToLexicalJson(current, {
        title: ctx?.title || tabTitle,
        url,
        currentTimeSeconds: ctx?.currentTimeSeconds,
      }),
    );
  }

  async function handleAppendSelection() {
    const ctx = await getActivePageContext();
    const sel = ctx?.selection?.trim();
    if (!sel) {
      throw new Error(
        "Select some text on the page first, then click Selection.",
      );
    }
    await appendToPinnedNoteWithContent((current) =>
      appendHighlightToLexicalJson(current, {
        quote: sel,
        title: ctx?.title || tabTitle,
        url: ctx?.url || tabUrl,
      }),
    );
  }

  async function handleUpdateHighlight(
    id: string,
    patch: { note?: string; collectionIds?: string[] },
  ) {
    setActionError("");
    const res = await chrome.runtime.sendMessage({
      type: "UPDATE_HIGHLIGHT",
      payload: { id, ...patch },
    });
    if (!res?.ok) {
      setActionError(
        friendlyErrorMessage(res?.error, "Could not update highlight."),
      );
      return;
    }
    const apply = (list: Highlight[]) =>
      list.map((h) =>
        h._id === id
          ? {
              ...h,
              ...(patch.note !== undefined ? { note: patch.note } : {}),
              ...(patch.collectionIds !== undefined
                ? {
                    collectionIds: patch.collectionIds,
                    collectionId: patch.collectionIds[0],
                  }
                : {}),
            }
          : h,
      );
    setPageHighlights(apply);
    setAllHighlights(apply);
  }

  async function deleteHighlight(h: Highlight) {
    await chrome.runtime.sendMessage({
      type: "DELETE_HIGHLIGHT",
      payload: { id: h._id },
    });
    if (tabId != null && stripMarginaliaTarget(h.url) === tabUrl) {
      try {
        await chrome.tabs.sendMessage(tabId, {
          type: "DELETE_HIGHLIGHT_MARK",
          payload: { id: h._id },
        });
      } catch {
        /* ignore */
      }
    }
    setPageHighlights((prev) => prev.filter((x) => x._id !== h._id));
    setAllHighlights((prev) => prev.filter((x) => x._id !== h._id));
  }

  async function openClipTrimmer() {
    if (!tabId) return;
    setClipError("");
    try {
      const response = await chrome.tabs.sendMessage(tabId, {
        type: "SHOW_YOUTUBE_CLIP_TRIMMER",
      });
      if (!response?.ok)
        throw new Error(response?.error ?? "Could not open clip trimmer.");
    } catch (error) {
      setClipError(
        friendlyErrorMessage(
          error,
          "We couldn’t open the clip trimmer on this page. Try refreshing YouTube and trying again.",
        ),
      );
    }
  }

  const isYouTubeVideo = Boolean(getYouTubeVideoId(tabUrl));
  const currentHostname = hostnameOf(tabUrl);

  if (!paired) {
    return (
      <div className="flex h-screen min-h-screen w-full flex-col items-center justify-center gap-3 bg-paper px-6 text-center font-ui">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-ink font-display text-xl font-medium text-paper shadow-[0_0_0_2px_var(--accent-color)]">
          M
        </div>
        <div className="font-display text-lg font-medium text-ink">
          Connect Marginalia
        </div>
        <p className="max-w-[260px] text-xs leading-6 text-ink-3">
          Open your dashboard to generate a pairing code, then paste it inside
          the Marginalia toolbar popup.
        </p>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            void chrome.tabs.create({ url: `${DASHBOARD_URL}/?connect=1` });
          }}
          className="mt-1 h-8 px-4 text-xs"
        >
          Open Dashboard to connect
        </Button>
      </div>
    );
  }

  const TABS: Array<{
    id: CompanionTab;
    label: string;
    icon: typeof Highlighter;
    badge?: number;
  }> = [
    {
      id: "capture",
      label: "Capture",
      icon: Highlighter,
      badge: pageHighlights.length > 0 ? pageHighlights.length : undefined,
    },
    {
      id: "note",
      label: "Note",
      icon: NotebookPen,
      badge: unseenNoteAdds > 0 ? unseenNoteAdds : undefined,
    },
    { id: "ask", label: "Ask", icon: Sparkles },
  ];

  return (
    <div className={PANEL_ROOT_CLASS} data-testid="sidepanel-root">
      {/* Compact active-page header */}
      <div className="w-full shrink-0 border-b border-rule px-3.5 py-2.5">
        <div className="flex w-full items-center gap-2">
          <div className={BRAND_BADGE_CLASS}>M</div>
          <span className="font-display text-[13.5px] font-medium text-ink">
            Reading Companion
          </span>
          <div className="min-w-0 flex-1" />
          <Button
            onClick={() => void load()}
            title="Refresh active tab"
            variant="ghost"
            size="icon"
            className={HEADER_ICON_BUTTON_CLASS}
          >
            <RefreshCw size={12} />
          </Button>
          <Button
            asChild
            variant="ghost"
            size="icon"
            className={HEADER_ICON_BUTTON_CLASS}
          >
            <a
              href={DASHBOARD_URL}
              target="_blank"
              rel="noreferrer"
              title="Open Marginalia Dashboard"
            >
              <ExternalLink size={12} />
            </a>
          </Button>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="truncate font-mono text-[9.5px] tracking-[0.04em] text-ink-4">
              {currentHostname || "Browser tab"}
            </div>
            {tabTitle && (
              <div className="truncate font-display text-[12px] text-ink-2">
                {tabTitle}
              </div>
            )}
          </div>
          <span className="shrink-0 font-mono text-[9.5px] text-ink-4">
            {pageHighlights.length} here · {allHighlights.length} total
          </span>
        </div>
        {pageHighlights.length > 0 && (
          <div className="mt-2 flex h-1 w-full gap-px overflow-hidden rounded-full bg-paper-3">
            {pageHighlights.map((highlight) => (
              <div
                key={`${highlight._id}-bar`}
                className={`flex-1 rounded-full ${HL_BG_CLASS[highlight.color]}`}
              />
            ))}
          </div>
        )}
      </div>

      {/* YouTube quick clip action when watching a video */}
      {isYouTubeVideo && (
        <div className="w-full shrink-0 border-b border-rule bg-paper-2 px-3.5 py-2">
          <Button
            onClick={() => void openClipTrimmer()}
            className="h-7 w-full text-[11.5px]"
          >
            <Scissors size={11} data-icon="inline-start" />
            Clip current moment
          </Button>
          {clipError && (
            <div className="mt-1 text-[10.5px] text-red-600">{clipError}</div>
          )}
        </div>
      )}

      {/* 3-mode Companion navigation bar */}
      <div
        role="tablist"
        aria-label="Reading Companion modes"
        className="grid w-full shrink-0 grid-cols-3 border-b border-rule bg-paper"
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`sidepanel-tab-${t.id}`}
              onClick={() => {
                setActiveTab(t.id);
                if (t.id === "note") setUnseenNoteAdds(0);
              }}
              className={`relative flex h-9 items-center justify-center gap-1.5 border-b-2 font-mono text-[10px] font-medium uppercase tracking-[0.06em] transition-colors ${
                active
                  ? "border-accent text-ink"
                  : "border-transparent text-ink-4 hover:text-ink-2"
              }`}
            >
              <Icon size={11.5} className={active ? "text-accent-2" : ""} />
              <span>{t.label}</span>
              {t.badge !== undefined && (
                <span
                  className={`rounded-full px-1.5 py-px font-mono text-[9px] tabular-nums ${
                    t.id === "note" && unseenNoteAdds > 0
                      ? "bg-accent text-paper"
                      : "bg-paper-3 text-ink-3"
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {actionError && (
        <div className="shrink-0 border-b border-rule bg-red-50 px-3.5 py-1.5 text-[10.5px] text-red-600">
          {actionError}
        </div>
      )}

      {/* Active mode body */}
      <div className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto">
        {loading ? (
          <div className="flex justify-center pt-16">
            <Loader2 size={18} className="animate-spin text-ink-4" />
          </div>
        ) : activeTab === "capture" ? (
          <CaptureTab
            scope={captureScope}
            onScopeChange={setCaptureScope}
            pageHighlights={pageHighlights}
            allHighlights={allHighlights}
            collections={collections}
            decks={decks}
            onRefreshDecks={refreshDecks}
            onJumpToHighlight={(h) =>
              void navigateToHighlight(h, tabUrl, tabId)
            }
            onDeleteHighlight={deleteHighlight}
            onUpdateHighlight={handleUpdateHighlight}
            onSendToPinnedNote={handleSendHighlightToNote}
          />
        ) : activeTab === "note" ? (
          <PinnedNoteTab
            notes={notes}
            pinnedNoteId={pinnedNoteId}
            onSelectPinnedNote={selectPinnedNote}
            onCreatePinnedNote={createPinnedNote}
            onUpdatePinnedNote={updateNote}
            onAppendPageLink={handleAppendPageLink}
            onAppendSelection={handleAppendSelection}
            onOpenInDashboard={(n) => {
              void chrome.tabs.create({
                url: `${DASHBOARD_URL}/notes/${encodeURIComponent(n._id)}`,
              });
            }}
          />
        ) : (
          <AskPageTab
            tabId={tabId}
            tabUrl={tabUrl}
            tabTitle={tabTitle}
            isYouTube={isYouTubeVideo}
            pageHighlights={pageHighlights}
            onSendAnswerToNote={handleSendAnswerToNote}
          />
        )}
      </div>
    </div>
  );
}
