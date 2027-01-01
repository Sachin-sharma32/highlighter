import { useEffect, useState, useCallback, useMemo } from "react";
import {
  BookOpen,
  RefreshCw,
  Loader2,
  ExternalLink,
  Scissors,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DASHBOARD_URL } from "@/lib/dashboard";
import { friendlyErrorMessage } from "@/lib/errors";
import { stripMarginaliaTarget } from "@/lib/urls";
import { getYouTubeVideoId, youtubeWatchUrl } from "@/lib/youtube";
import { hostnameOf, navigateToHighlight } from "./helpers";
import {
  HL_BG_CLASS,
  type Collection,
  type Highlight,
  type HighlightsView,
  type Note,
  type Tab,
} from "./types";
import { HighlightsTab } from "./components/HighlightsTab";
import { CollectionsTab } from "./components/CollectionsTab";
import { AllPagesTab } from "./components/AllPagesTab";
import { NotesTab } from "./components/NotesTab";
import { NoteEditorView } from "@/components/NoteEditorView";

const PANEL_ROOT_CLASS =
  "flex h-screen min-h-screen w-full flex-col overflow-hidden bg-paper font-ui";
const BRAND_BADGE_CLASS =
  "flex size-[22px] shrink-0 items-center justify-center rounded-[5px] bg-ink font-display text-[13px] font-medium text-paper ring-[1.5px] ring-accent";
const HEADER_ICON_BUTTON_CLASS = "size-8 shrink-0 rounded p-1";
const TAB_TRIGGER_BASE_CLASS =
  "h-9 flex-1 rounded-none border-b-2 px-0 font-mono text-[10px] font-medium uppercase tracking-[0.06em]";
const FOOTER_ACTION_CLASS = "h-8 w-full rounded-[7px] text-xs";

const VIEW_OPTIONS: { key: HighlightsView; label: string }[] = [
  { key: "highlights", label: "Highlights" },
  { key: "collections", label: "Collections" },
  { key: "all", label: "All pages" },
];

export default function SidePanel() {
  const [pageHighlights, setPageHighlights] = useState<Highlight[]>([]);
  const [allHighlights, setAllHighlights] = useState<Highlight[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [tabUrl, setTabUrl] = useState("");
  const [tabTitle, setTabTitle] = useState("");
  const [tabId, setTabId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [paired, setPaired] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>("highlights");
  const [highlightsView, setHighlightsView] =
    useState<HighlightsView>("highlights");
  const [domainFilter, setDomainFilter] = useState<string>("__current__");
  const [selectedCollection, setSelectedCollection] = useState<string | null>(
    null,
  );
  const [clipError, setClipError] = useState("");
  const [actionError, setActionError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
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

    const [pageRes, allRes, collectionsRes, notesRes] = await Promise.all([
      url
        ? chrome.runtime.sendMessage({
            type: "LIST_FOR_URL",
            payload: { url },
          })
        : Promise.resolve({ ok: true, data: [] }),
      chrome.runtime.sendMessage({ type: "LIST_ALL_HIGHLIGHTS" }),
      chrome.runtime.sendMessage({ type: "LIST_COLLECTIONS" }),
      chrome.runtime.sendMessage({ type: "LIST_NOTES" }),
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
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const handleSaved = (message: { type?: string }) => {
      if (message?.type === "YOUTUBE_CLIP_SAVED") {
        void load();
      }
    };
    chrome.runtime.onMessage.addListener(handleSaved);
    return () => chrome.runtime.onMessage.removeListener(handleSaved);
  }, [load]);

  useEffect(() => {
    const handleActivated = () => {
      void load();
    };
    const handleUpdated = (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
    ) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        void load();
      }
    };

    chrome.tabs.onActivated.addListener(handleActivated);
    chrome.tabs.onUpdated.addListener(handleUpdated);

    return () => {
      chrome.tabs.onActivated.removeListener(handleActivated);
      chrome.tabs.onUpdated.removeListener(handleUpdated);
    };
  }, [load, tabId]);

  const allDomains = useMemo(() => {
    const domains = new Map<string, number>();
    for (const h of allHighlights) {
      const d = hostnameOf(h.url);
      domains.set(d, (domains.get(d) ?? 0) + 1);
    }
    return Array.from(domains.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([domain, count]) => ({ domain, count }));
  }, [allHighlights]);

  const currentHostname = hostnameOf(tabUrl);

  const filteredHighlights = useMemo(() => {
    if (domainFilter === "__all__") return allHighlights;
    const domain =
      domainFilter === "__current__" ? currentHostname : domainFilter;
    return allHighlights.filter((h) => hostnameOf(h.url) === domain);
  }, [domainFilter, currentHostname, allHighlights]);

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

  async function createNote(title: string, content: string) {
    setActionError("");
    const res = await chrome.runtime.sendMessage({
      type: "CREATE_NOTE",
      payload: { title, content, type: "note" },
    });
    if (!res?.ok) {
      throw new Error(res?.error ?? "Could not create note.");
    }
    const now = Date.now();
    const created: Note = {
      _id: res.data.id as string,
      title,
      content,
      type: "note",
      createdAt: now,
      updatedAt: now,
    };
    setNotes((prev) => [created, ...prev]);
    setEditingNoteId(created._id);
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

  async function deleteNote(note: Note) {
    setActionError("");
    const res = await chrome.runtime.sendMessage({
      type: "DELETE_NOTE",
      payload: { id: note._id },
    });
    if (!res?.ok) {
      setActionError(
        friendlyErrorMessage(res?.error, "Could not delete note."),
      );
      return;
    }
    setNotes((prev) => prev.filter((n) => n._id !== note._id));
    if (editingNoteId === note._id) setEditingNoteId(null);
  }

  function openNote(note: Note) {
    setEditingNoteId(note._id);
  }

  async function openNoteInDashboard(note: Note) {
    await chrome.tabs.create({
      url: `${DASHBOARD_URL}/notes/${encodeURIComponent(note._id)}`,
    });
  }

  async function openDashboardNotes() {
    await chrome.tabs.create({ url: `${DASHBOARD_URL}/notes` });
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
          "We couldn’t open the clip trimmer on this page. Try refreshing YouTube and again.",
        ),
      );
    }
  }

  const onRowClick = (h: Highlight) =>
    void navigateToHighlight(h, tabUrl, tabId);
  const isYouTubeVideo = Boolean(getYouTubeVideoId(tabUrl));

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

  const activeNote =
    activeTab === "notes" && editingNoteId
      ? notes.find((n) => n._id === editingNoteId)
      : null;

  if (activeNote) {
    return (
      <div className={PANEL_ROOT_CLASS} data-testid="sidepanel-root">
        <NoteEditorView
          key={activeNote._id}
          note={activeNote}
          onBack={() => setEditingNoteId(null)}
          onSave={(patch) => updateNote(activeNote._id, patch)}
          onDelete={() => deleteNote(activeNote)}
          onOpenInDashboard={() => void openNoteInDashboard(activeNote)}
        />
      </div>
    );
  }

  return (
    <div className={PANEL_ROOT_CLASS} data-testid="sidepanel-root">
      <div className="w-full shrink-0 border-b border-rule px-4 py-[14px]">
        <div className="mb-1 flex w-full items-center gap-2">
          <div className={BRAND_BADGE_CLASS}>M</div>
          <span className="font-display text-sm font-medium text-ink">
            Marginalia
          </span>
          <div className="min-w-0 flex-1" />
          <Button
            onClick={() => void load()}
            title="Refresh"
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
              title="Open dashboard"
            >
              <ExternalLink size={12} />
            </a>
          </Button>
        </div>
        <div className="truncate font-mono text-[10px] tracking-[0.04em] text-ink-4">
          {currentHostname}
        </div>
        {tabTitle && (
          <div className="mt-0.5 truncate font-display text-[13px] text-ink-2">
            {tabTitle}
          </div>
        )}
        <div className="mt-2.5 flex w-full items-center justify-between gap-3">
          <span className="min-w-0 truncate text-xs text-ink-3">
            {pageHighlights.length} highlight
            {pageHighlights.length !== 1 ? "s" : ""} here ·{" "}
            {allHighlights.length} total
          </span>
          {pageHighlights.length > 0 && (
            <div className="flex h-1 w-20 shrink-0 gap-px overflow-hidden rounded-full sm:w-28">
              {pageHighlights.map((highlight) => (
                <div
                  key={`${highlight._id}-summary`}
                  className={`flex-1 rounded-full ${HL_BG_CLASS[highlight.color]}`}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {isYouTubeVideo && (
        <div className="w-full shrink-0 border-b border-rule bg-paper-2 px-4 py-2">
          <Button
            onClick={() => void openClipTrimmer()}
            className="h-8 w-full text-xs"
          >
            <Scissors size={12} data-icon="inline-start" />
            Clip current moment
          </Button>
          {clipError && (
            <div className="mt-1 text-[11px] text-red-600">{clipError}</div>
          )}
        </div>
      )}

      <div className="flex w-full shrink-0 border-b border-rule">
        <Button
          data-testid="sidepanel-tab-highlights"
          onClick={() => {
            setActiveTab("highlights");
            setEditingNoteId(null);
          }}
          variant="ghost"
          size="sm"
          className={`${TAB_TRIGGER_BASE_CLASS} ${
            activeTab === "highlights"
              ? "border-accent text-ink"
              : "border-transparent text-ink-4 hover:text-ink-2"
          }`}
        >
          Highlights ({allHighlights.length})
        </Button>
        <Button
          data-testid="sidepanel-tab-notes"
          onClick={() => setActiveTab("notes")}
          variant="ghost"
          size="sm"
          className={`${TAB_TRIGGER_BASE_CLASS} ${
            activeTab === "notes"
              ? "border-accent text-ink"
              : "border-transparent text-ink-4 hover:text-ink-2"
          }`}
        >
          Notes ({notes.length})
        </Button>
      </div>

      {actionError && (
        <div className="shrink-0 border-b border-rule bg-red-50 px-4 py-1.5 text-[11px] text-red-600">
          {actionError}
        </div>
      )}

      <div className="min-h-0 w-full flex-1 flex flex-col overflow-y-auto">
        {loading ? (
          <div className="flex justify-center pt-16">
            <Loader2 size={18} className="animate-spin text-ink-4" />
          </div>
        ) : activeTab === "highlights" ? (
          <div className="flex min-h-full w-full flex-col">
            <div className="w-full shrink-0 border-b border-rule bg-paper-2 px-3 py-2">
              <div className="grid w-full grid-cols-3 gap-1 rounded-lg border border-rule bg-paper p-0.5">
                {VIEW_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`sidepanel-view-${opt.key}`}
                    onClick={() => setHighlightsView(opt.key)}
                    className={`min-w-0 truncate rounded-md px-2 py-1.5 font-mono text-[10px] font-medium transition-colors ${
                      highlightsView === opt.key
                        ? "bg-paper-2 text-ink shadow-paper-1"
                        : "text-ink-4 hover:text-ink-2"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-full flex-1">
              {highlightsView === "highlights" ? (
                <HighlightsTab
                  highlights={filteredHighlights}
                  onRowClick={onRowClick}
                  onDelete={deleteHighlight}
                  domains={allDomains}
                  domainFilter={domainFilter}
                  setDomainFilter={setDomainFilter}
                  currentHostname={currentHostname}
                />
              ) : highlightsView === "collections" ? (
                <CollectionsTab
                  collections={collections}
                  highlights={allHighlights}
                  onRowClick={onRowClick}
                  onDelete={deleteHighlight}
                  selectedCollection={selectedCollection}
                  setSelectedCollection={setSelectedCollection}
                />
              ) : (
                <AllPagesTab
                  highlights={allHighlights}
                  onRowClick={onRowClick}
                  onDelete={deleteHighlight}
                />
              )}
            </div>
          </div>
        ) : (
          <NotesTab
            notes={notes}
            onOpen={openNote}
            onCreate={createNote}
            onDelete={deleteNote}
            onOpenDashboardNotes={() => void openDashboardNotes()}
          />
        )}
      </div>

      <div className="w-full shrink-0 border-t border-rule bg-paper-2 px-4 py-2.5">
        <Button
          onClick={() =>
            chrome.tabs.create({
              url:
                activeTab === "notes"
                  ? `${DASHBOARD_URL}/notes`
                  : `${DASHBOARD_URL}/inbox`,
            })
          }
          className={FOOTER_ACTION_CLASS}
        >
          <BookOpen size={12} data-icon="inline-start" />
          {activeTab === "notes" ? "Open notes in dashboard" : "Open dashboard"}
        </Button>
      </div>
    </div>
  );
}
