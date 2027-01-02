import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowUpRight,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FilePlus2,
  Layers,
  Link,
  MoreHorizontal,
  Share2,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useAppStore } from "@/store";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePaneLayout } from "@/contexts/PaneLayoutContext";
import { isDesktopApp } from "@/lib/desktop";
import { IosBackButton, IosNavBar } from "@/components/mobile/IosNavBar";
import { IosActionSheet } from "@/components/mobile/IosSheet";
import { IosSwipeBack } from "@/components/mobile/IosSwipeBack";
import { friendlyErrorMessage } from "@/lib/errors";
import { lexicalJsonFromMarkdown } from "@/lib/noteContent";
import { collectionPath, highlightPath, notePath } from "@/lib/routes";
import { DetailToolbar } from "./DetailToolbar";
import { SourceMetadata } from "./SourceMetadata";
import { YouTubeClipPlayer } from "./YouTubeClipPlayer";
import { MetadataStrip } from "./MetadataStrip";
import { NoteEditor } from "./NoteEditor";
import { RelatedSection } from "./RelatedSection";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { WorkspaceItemSwitcher } from "@/components/WorkspaceItemSwitcher";
import { CardEditorModal } from "@/components/Anki/CardEditorModal";
import { PaperDogEar } from "@/components/PaperDogEar";
import {
  COLORS,
  HL_COLORS,
  highlightDisplayText,
  sourceUrl,
  type Collection,
  type DetailHighlight,
  type HighlightColor,
  type ListHighlight,
} from "./lib";

export function HighlightDetail({
  mobileHidden = false,
}: {
  mobileHidden?: boolean;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { collapseListColumn } = usePaneLayout();
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const {
    activeCollectionId,
    activeTag,
    activeDomain,
    selectedHighlightId,
    setActiveTag,
    setSelectedHighlight,
    searchQuery,
    setCommandPaletteOpen,
    setAiDialogOpen,
    sidePanelOpen,
    openInSidePanel,
  } = useAppStore();
  const rootShow = mobileHidden
    ? collapseListColumn
      ? "hidden"
      : "hidden md:flex"
    : "flex";
  const reserveWebToggleSpace = !isMobile && !isDesktopApp() && !sidePanelOpen;
  const isSpecial = ["inbox", "all", "notes"].includes(
    activeCollectionId as string,
  );
  const rawNavigationHighlights = useQuery(api.highlights.list, {
    collectionId: isSpecial
      ? undefined
      : (activeCollectionId as Id<"collections">),
    filter: activeCollectionId === "notes" ? "notes" : undefined,
    search: searchQuery || undefined,
  });
  const navigationHighlights = useMemo(
    () => (rawNavigationHighlights ?? []) as ListHighlight[],
    [rawNavigationHighlights],
  );
  const collections = (useQuery(api.collections.list) ?? []) as Collection[];
  const highlight = useQuery(
    api.highlights.byId,
    selectedHighlightId ? { id: selectedHighlightId } : "skip",
  ) as DetailHighlight | null | undefined;
  const setNote = useMutation(api.highlights.setNote);
  const setColor = useMutation(api.highlights.setColor);
  const update = useMutation(api.highlights.update);
  const remove = useMutation(api.highlights.remove);
  const createNote = useMutation(api.notes.create);
  const createTodo = useMutation(api.todos.create);
  const tzOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [creatingNote, setCreatingNote] = useState(false);
  const [flashcardOpen, setFlashcardOpen] = useState(false);
  const flashcardDecks = useQuery(
    api.flashcards.listDecks,
    flashcardOpen ? { tzOffsetMinutes } : "skip",
  );
  const flashcardPrefill = useMemo(() => {
    if (!flashcardOpen || !highlight) return null;
    return {
      front: highlight.note?.trim()
        ? `${highlight.note.trim()}\n\n(From: ${highlight.title})`
        : `Recall this passage from "${highlight.title}":`,
      back: highlightDisplayText(highlight),
      tags: ["highlight", ...highlight.tags],
      sourceHighlightId: highlight._id,
    };
  }, [flashcardOpen, highlight]);

  const visibleHighlightIds = useMemo(() => {
    const visible = activeTag
      ? navigationHighlights.filter((h) => h.tags.includes(activeTag))
      : activeDomain
        ? navigationHighlights.filter((h) => {
            try {
              return (
                new URL(h.url).hostname.replace(/^www\./, "") === activeDomain
              );
            } catch {
              return false;
            }
          })
        : activeCollectionId === "inbox"
          ? navigationHighlights.filter((h) => !h.collectionId)
          : navigationHighlights;
    return visible.map((h) => h._id);
  }, [activeCollectionId, activeDomain, activeTag, navigationHighlights]);

  const currentIndex = selectedHighlightId
    ? visibleHighlightIds.findIndex((id) => id === selectedHighlightId)
    : -1;
  const previousHighlightId =
    currentIndex > 0 ? visibleHighlightIds[currentIndex - 1] : null;
  const nextHighlightId =
    currentIndex >= 0 && currentIndex < visibleHighlightIds.length - 1
      ? visibleHighlightIds[currentIndex + 1]
      : null;
  const positionLabel =
    currentIndex >= 0 && visibleHighlightIds.length > 0
      ? `${currentIndex + 1} / ${visibleHighlightIds.length}`
      : undefined;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      if (!highlight) return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }

      // Never hijack OS/browser shortcuts like Ctrl+C, Ctrl+1..5, Ctrl+J, Alt+*.
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const colorIndex = Number(event.key) - 1;
      if (colorIndex >= 0 && colorIndex < COLORS.length) {
        event.preventDefault();
        void setColor({ id: highlight._id, color: COLORS[colorIndex] }).catch(
          () => toast.error("Couldn’t update highlight color."),
        );
      }
      if (event.key.toLowerCase() === "j" && nextHighlightId) {
        event.preventDefault();
        setSelectedHighlight(nextHighlightId);
        navigate(
          highlightPath(nextHighlightId, {
            collectionId: activeCollectionId,
            tag: activeTag,
            domain: activeDomain,
          }),
        );
      }
      if (event.key.toLowerCase() === "k" && previousHighlightId) {
        event.preventDefault();
        setSelectedHighlight(previousHighlightId);
        navigate(
          highlightPath(previousHighlightId, {
            collectionId: activeCollectionId,
            tag: activeTag,
            domain: activeDomain,
          }),
        );
      }
      if (event.key.toLowerCase() === "c") {
        event.preventDefault();
        void navigator.clipboard
          .writeText(highlightDisplayText(highlight))
          .then(() => toast.success("Copied to clipboard"))
          .catch(() => toast.error("Couldn’t copy to clipboard."));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    activeCollectionId,
    activeDomain,
    activeTag,
    highlight,
    navigate,
    nextHighlightId,
    previousHighlightId,
    setColor,
    setCommandPaletteOpen,
    setSelectedHighlight,
  ]);

  if (!selectedHighlightId) {
    return (
      <div
        className={`${rootShow} flex-1 items-center justify-center bg-paper`}
      >
        <div className="flex animate-fade-up flex-col items-center gap-4 text-center">
          <span
            aria-hidden
            className="select-none font-display text-[64px] leading-none text-paper-3"
          >
            &ldquo;
          </span>
          <p
            data-testid="highlight-detail-empty"
            className="m-0 -mt-6 text-[13px] text-ink-4"
          >
            Select a highlight to read it here
          </p>
          <div className="mt-2 flex items-center gap-3 font-mono text-[10px] text-ink-4">
            <span className="flex items-center gap-1">
              <kbd>J</kbd>
              <kbd>K</kbd> navigate
            </span>
            <span className="flex items-center gap-1">
              <kbd>1</kbd>–<kbd>5</kbd> recolour
            </span>
            <span className="flex items-center gap-1">
              <kbd>C</kbd> copy
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (!highlight) {
    return (
      <div
        data-testid="highlight-detail-loading"
        className={`${rootShow} flex-1 flex-col bg-paper`}
      >
        <div className="h-11 shrink-0 border-b border-rule" />
        <div className="flex-1 px-4 py-6 sm:px-8 sm:py-8 lg:px-14 lg:py-10">
          <div className="mx-auto max-w-[660px] space-y-6">
            <div className="skeleton h-4 w-1/2" />
            <div className="space-y-3 rounded-xl border border-rule p-7">
              <div className="skeleton h-5 w-full" />
              <div className="skeleton h-5 w-11/12" />
              <div className="skeleton h-5 w-2/3" />
            </div>
            <div className="flex gap-2">
              <div className="skeleton h-5 w-24" />
              <div className="skeleton h-5 w-16" />
            </div>
            <div className="skeleton h-28 w-full rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  async function handleColorChange(color: HighlightColor) {
    if (!highlight) return;
    try {
      await setColor({ id: highlight._id, color });
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t update the highlight color. Please try again.",
        ),
      );
    }
  }

  async function handleAddTag(tag: string) {
    if (!highlight || highlight.tags.includes(tag)) return;
    try {
      await update({ id: highlight._id, tags: [...highlight.tags, tag] });
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t add that tag. Please try again.",
        ),
      );
    }
  }

  async function handleRemoveTag(tag: string) {
    if (!highlight) return;
    try {
      await update({
        id: highlight._id,
        tags: highlight.tags.filter((t: string) => t !== tag),
      });
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t remove that tag. Please try again.",
        ),
      );
    }
  }

  async function handleCollectionChange(value: string) {
    if (!highlight) return;
    try {
      await update({
        id: highlight._id,
        collectionId:
          value === "inbox" ? undefined : (value as Id<"collections">),
      });
      toast.success(
        value === "inbox" ? "Moved to inbox" : "Added to collection",
      );
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t move that highlight. Please try again.",
        ),
      );
    }
  }

  async function handleDelete() {
    if (!highlight) return;
    try {
      await remove({ id: highlight._id });
      setSelectedHighlight(null);
      toast.success("Highlight moved to Archive");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t delete that highlight. Please try again.",
        ),
      );
    }
  }

  async function handlePromoteToNote() {
    if (!highlight) return;
    setCreatingNote(true);
    try {
      const url = sourceUrl(highlight);
      const quoteText = highlightDisplayText(highlight);
      const title =
        (highlight.title || quoteText.slice(0, 56)).slice(0, 72) ||
        "Note from highlight";
      const mdParts = [
        `> ${quoteText}`,
        "",
        `Source: [${highlight.title || url}](${url})${highlight.author ? ` — ${highlight.author}` : ""}`,
      ];
      if (highlight.transcript?.trim()) {
        mdParts.push("", "## Clip Transcript", "", highlight.transcript.trim());
      }
      if (highlight.note?.trim()) {
        mdParts.push("", "## Thoughts", "", highlight.note.trim());
      }
      if (highlight.tags.length > 0) {
        mdParts.push(
          "",
          `Tags: ${highlight.tags.map((t) => `#${t}`).join(" ")}`,
        );
      }
      const noteId = await createNote({
        type: "note",
        title,
        content: lexicalJsonFromMarkdown(mdParts.join("\n")),
        collectionId: highlight.collectionId,
      });
      toast.success("Created note from highlight");
      navigate(notePath(noteId));
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "Couldn’t create a note from this highlight.",
        ),
      );
    } finally {
      setCreatingNote(false);
    }
  }

  async function handleCreateTask() {
    if (!highlight) return;
    try {
      const displayText = highlightDisplayText(highlight);
      await createTodo({
        text: `Follow up: ${displayText.slice(0, 100)}${displayText.length > 100 ? "…" : ""}`,
        link: sourceUrl(highlight),
        linkTitle: highlight.title,
      });
      toast.success("Added to Tasks", {
        action: {
          label: "View",
          onClick: () => navigate("/tasks"),
        },
      });
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t create task."));
    }
  }

  async function handleCopy() {
    if (!highlight) return;
    try {
      await navigator.clipboard.writeText(highlightDisplayText(highlight));
      toast.success("Copied to clipboard");
    } catch {
      toast.error("Couldn’t copy to clipboard.");
    }
  }

  async function handleShare() {
    if (!highlight) return;
    const url = sourceUrl(highlight);
    const shareText = `"${highlightDisplayText(highlight)}"\n\n${url}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: highlight.title || "Marginalia highlight",
          text: shareText,
          url,
        });
        return;
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(shareText);
      toast.success("Share text copied");
    } catch {
      toast.error("Couldn’t copy share text.");
    }
  }

  async function handleCopyLink() {
    if (!highlight) return;
    try {
      await navigator.clipboard.writeText(sourceUrl(highlight));
      toast.success("Source link copied");
    } catch {
      toast.error("Couldn’t copy link.");
    }
  }

  const accentHex = HL_COLORS[highlight.color] ?? HL_COLORS.amber;

  function goBackToList() {
    setSelectedHighlight(null);
    navigate(collectionPath(activeCollectionId));
  }

  function goPrev() {
    if (!previousHighlightId) return;
    setSelectedHighlight(previousHighlightId);
    navigate(
      highlightPath(previousHighlightId, {
        collectionId: activeCollectionId,
        tag: activeTag,
        domain: activeDomain,
      }),
    );
  }

  function goNext() {
    if (!nextHighlightId) return;
    setSelectedHighlight(nextHighlightId);
    navigate(
      highlightPath(nextHighlightId, {
        collectionId: activeCollectionId,
        tag: activeTag,
        domain: activeDomain,
      }),
    );
  }

  if (isMobile) {
    if (mobileHidden) return null;
    const parentCol = collections.find((c) => c._id === activeCollectionId);
    const backLabel = activeDomain
      ? activeDomain
      : activeTag
        ? `#${activeTag}`
        : activeCollectionId === "inbox"
          ? "Inbox"
          : activeCollectionId === "notes"
            ? "Annotated"
            : (parentCol?.name ?? "Highlights");

    return (
      <IosSwipeBack
        onBack={goBackToList}
        className="animate-ios-push min-h-0 flex-1 overflow-hidden bg-[var(--ios-grouped-canvas)]"
      >
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ios-grouped-canvas)]"
          data-testid="highlight-detail"
        >
          <IosNavBar
            collapsed
            left={<IosBackButton label={backLabel} onClick={goBackToList} />}
            center={
              positionLabel ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!previousHighlightId}
                    onClick={goPrev}
                    aria-label="Previous highlight"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-ink-2 active:bg-paper-2 disabled:opacity-30"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <span className="font-mono text-[11.5px] tabular-nums text-ink-3">
                    {positionLabel}
                  </span>
                  <button
                    type="button"
                    disabled={!nextHighlightId}
                    onClick={goNext}
                    aria-label="Next highlight"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-ink-2 active:bg-paper-2 disabled:opacity-30"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              ) : null
            }
            right={
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setAiDialogOpen(true)}
                  aria-label="Ask Marginalia about this highlight"
                  className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-accent-2 active:bg-paper-2"
                >
                  <Sparkles size={17} />
                </button>
                <button
                  type="button"
                  onClick={() => void handleShare()}
                  aria-label="Share highlight"
                  className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-ink-2 active:bg-paper-2"
                >
                  <Share2 size={17} />
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(true)}
                  aria-label="More actions"
                  className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-ink-2 active:bg-paper-2"
                >
                  <MoreHorizontal size={20} />
                </button>
              </div>
            }
          />

          <div className="ios-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-[max(28px,env(safe-area-inset-bottom))] pt-4">
            <article key={highlight._id} className="space-y-4">
              {/* Editorial Quote & Source Card */}
              <div className="rounded-[18px] border border-rule/70 bg-[var(--ios-grouped-card)] p-5 shadow-[0_2px_8px_rgba(25,15,5,0.04)]">
                <SourceMetadata highlight={highlight} />
                <YouTubeClipPlayer highlight={highlight} />

                {highlight.transcript?.trim() && (
                  <div className="mb-4 rounded-xl border border-rule bg-paper-2/60 px-4 py-3">
                    <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                      Clip transcript
                    </div>
                    <p className="m-0 text-[13.5px] leading-relaxed text-ink-2">
                      {highlight.transcript}
                    </p>
                  </div>
                )}

                <blockquote
                  data-testid="highlight-detail-quote"
                  className="relative m-0 rounded-r-xl border-l-[4px] bg-paper-2/45 py-4 pl-4 pr-3 font-display text-[19.5px] leading-[1.52] tracking-[-0.012em] text-ink"
                  style={{ borderLeftColor: accentHex }}
                >
                  {highlightDisplayText(highlight)}
                </blockquote>
              </div>

              {/* Quick Action Pill Strip */}
              <div className="noscroll flex items-center gap-2 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  disabled={creatingNote}
                  onClick={() => void handlePromoteToNote()}
                  className="ios-chrome inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border border-rule/80 bg-[var(--ios-grouped-card)] px-3.5 text-[13px] font-medium text-ink active:scale-95"
                >
                  <FilePlus2 size={14} className="text-accent-2" />
                  {creatingNote ? "Creating…" : "To Note"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreateTask()}
                  className="ios-chrome inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border border-rule/80 bg-[var(--ios-grouped-card)] px-3.5 text-[13px] font-medium text-ink active:scale-95"
                >
                  <CheckSquare size={14} className="text-accent-2" />
                  To Task
                </button>
                <button
                  type="button"
                  onClick={() => setFlashcardOpen(true)}
                  className="ios-chrome inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border border-rule/80 bg-[var(--ios-grouped-card)] px-3.5 text-[13px] font-medium text-ink active:scale-95"
                >
                  <Layers size={14} className="text-accent-2" />
                  Flashcard
                </button>
                <a
                  href={sourceUrl(highlight)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ios-chrome inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border border-rule/80 bg-[var(--ios-grouped-card)] px-3.5 text-[13px] font-medium text-ink active:scale-95"
                >
                  <ExternalLink size={14} className="text-ink-3" />
                  Source
                </a>
              </div>

              {/* Touch-First Metadata Card */}
              <div className="rounded-[16px] border border-rule/70 bg-[var(--ios-grouped-card)] p-4">
                <MetadataStrip
                  color={highlight.color}
                  collectionId={highlight.collectionId}
                  collections={collections}
                  tags={highlight.tags}
                  activeTag={activeTag}
                  onColorChange={(color) => void handleColorChange(color)}
                  onCollectionChange={(value) =>
                    void handleCollectionChange(value)
                  }
                  onSelectTag={setActiveTag}
                  onAddTag={(tag) => void handleAddTag(tag)}
                  onRemoveTag={(tag) => void handleRemoveTag(tag)}
                />
              </div>

              {/* Marginal Note */}
              <section className="rounded-[16px] border border-rule/70 bg-[var(--ios-grouped-card)] p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <label
                    htmlFor="marginal-note"
                    className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3"
                  >
                    Marginal note
                  </label>
                  <button
                    type="button"
                    disabled={creatingNote}
                    onClick={() => void handlePromoteToNote()}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-accent-2 active:opacity-60"
                  >
                    Expand <ArrowUpRight size={12} />
                  </button>
                </div>
                <NoteEditor
                  key={highlight._id}
                  highlightId={highlight._id}
                  initialNote={highlight.note ?? ""}
                  onSave={setNote}
                />
              </section>

              <RelatedSection highlightId={highlight._id} />
            </article>
          </div>

          <IosActionSheet
            open={mobileMoreOpen}
            onOpenChange={setMobileMoreOpen}
            title="Highlight Actions"
            actions={[
              {
                label: "Copy Quote",
                icon: <Copy size={17} />,
                onSelect: () => void handleCopy(),
              },
              {
                label: "Copy Source Link",
                icon: <Link size={17} />,
                onSelect: () => void handleCopyLink(),
              },
              {
                label: "Open Source Page",
                icon: <ExternalLink size={17} />,
                onSelect: () => {
                  window.open(
                    sourceUrl(highlight),
                    "_blank",
                    "noopener,noreferrer",
                  );
                },
              },
              {
                label: "Send to Full Note",
                icon: <FilePlus2 size={17} />,
                onSelect: () => void handlePromoteToNote(),
              },
              {
                label: "Turn into Task",
                icon: <CheckSquare size={17} />,
                onSelect: () => void handleCreateTask(),
              },
              {
                label: "Add to Anki Deck",
                icon: <Layers size={17} />,
                onSelect: () => setFlashcardOpen(true),
              },
              {
                label: "Move to Archive",
                icon: <Trash2 size={17} />,
                destructive: true,
                onSelect: () => setDeleteDialogOpen(true),
              },
            ]}
          />

          <CardEditorModal
            open={flashcardOpen}
            onOpenChange={setFlashcardOpen}
            decks={flashcardDecks ?? []}
            prefill={flashcardPrefill}
          />
          <ConfirmDeleteDialog
            open={deleteDialogOpen}
            title="Move highlight to Archive?"
            description="This highlight and its note will move to Archive and can be restored before being automatically deleted."
            confirmLabel="Move to Archive"
            onOpenChange={setDeleteDialogOpen}
            onConfirm={() => void handleDelete()}
          />
        </div>
      </IosSwipeBack>
    );
  }

  return (
    <div
      className={`${rootShow} min-w-0 flex-1 flex-col overflow-hidden bg-paper`}
      data-testid="highlight-detail"
    >
      <DetailToolbar
        positionLabel={positionLabel}
        sourceHref={sourceUrl(highlight)}
        hasPrevious={Boolean(previousHighlightId)}
        hasNext={Boolean(nextHighlightId)}
        creatingNote={creatingNote}
        alwaysShowBack={collapseListColumn}
        leftSlot={collapseListColumn ? <WorkspaceItemSwitcher /> : undefined}
        reserveRightSpace={reserveWebToggleSpace}
        onBack={() => {
          setSelectedHighlight(null);
          navigate(collectionPath(activeCollectionId));
        }}
        onPrevious={() => {
          if (!previousHighlightId) return;
          setSelectedHighlight(previousHighlightId);
          navigate(
            highlightPath(previousHighlightId, {
              collectionId: activeCollectionId,
              tag: activeTag,
              domain: activeDomain,
            }),
          );
        }}
        onNext={() => {
          if (!nextHighlightId) return;
          setSelectedHighlight(nextHighlightId);
          navigate(
            highlightPath(nextHighlightId, {
              collectionId: activeCollectionId,
              tag: activeTag,
              domain: activeDomain,
            }),
          );
        }}
        onCopy={() => void handleCopy()}
        onShare={() => void handleShare()}
        onCopyLink={() => void handleCopyLink()}
        onPromoteToNote={() => void handlePromoteToNote()}
        onCreateTask={() => void handleCreateTask()}
        onCreateFlashcard={() => setFlashcardOpen(true)}
        onOpenInSideBrowser={
          isDesktopApp()
            ? () =>
                openInSidePanel({
                  kind: "browser",
                  url: sourceUrl(highlight),
                })
            : undefined
        }
        onDelete={() => setDeleteDialogOpen(true)}
      />
      <CardEditorModal
        open={flashcardOpen}
        onOpenChange={setFlashcardOpen}
        decks={flashcardDecks ?? []}
        prefill={flashcardPrefill}
      />
      <ConfirmDeleteDialog
        open={deleteDialogOpen}
        title="Move highlight to Archive?"
        description="This highlight and its note will move to Archive and can be restored before being automatically deleted."
        confirmLabel="Move to Archive"
        onOpenChange={setDeleteDialogOpen}
        onConfirm={() => void handleDelete()}
      />

      <div className="noscroll flex-1 overflow-y-auto px-5 py-7 sm:px-9 sm:py-9 lg:px-14 lg:py-11">
        <article
          key={highlight._id}
          className="mx-auto max-w-[660px] animate-fade-up"
        >
          <SourceMetadata highlight={highlight} />

          <YouTubeClipPlayer highlight={highlight} />

          {highlight.transcript?.trim() && (
            <div className="mb-5 rounded-xl border border-rule bg-paper-2/55 px-5 py-4">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                Clip transcript
              </div>
              <p className="text-[13px] leading-relaxed text-ink-2">
                {highlight.transcript}
              </p>
            </div>
          )}

          {/* Calm editorial quote card with subtle color accent bar */}
          <blockquote
            data-testid="highlight-detail-quote"
            className="relative m-0 rounded-r-xl border border-l-[4px] border-rule bg-paper-2/50 px-6 py-6 font-display text-[20px] leading-[1.52] tracking-[-0.012em] text-ink sm:px-7 sm:py-7 sm:text-[22px]"
            style={{ borderLeftColor: accentHex }}
          >
            {highlightDisplayText(highlight)}
            <PaperDogEar itemId={`hl:${highlight._id}`} />
          </blockquote>

          <div className="mt-5">
            <MetadataStrip
              color={highlight.color}
              collectionId={highlight.collectionId}
              collections={collections}
              tags={highlight.tags}
              activeTag={activeTag}
              onColorChange={(color) => void handleColorChange(color)}
              onCollectionChange={(value) => void handleCollectionChange(value)}
              onSelectTag={setActiveTag}
              onAddTag={(tag) => void handleAddTag(tag)}
              onRemoveTag={(tag) => void handleRemoveTag(tag)}
            />
          </div>

          <section className="mt-8">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <label
                htmlFor="marginal-note"
                className="font-mono text-[10.5px] font-medium uppercase tracking-[0.09em] text-ink-3"
              >
                Marginal note
              </label>
              <button
                type="button"
                disabled={creatingNote}
                onClick={() => void handlePromoteToNote()}
                className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-4 transition-colors hover:text-accent-2 disabled:opacity-50"
              >
                Expand to full note <ArrowUpRight size={11} />
              </button>
            </div>
            <NoteEditor
              key={highlight._id}
              highlightId={highlight._id}
              initialNote={highlight.note ?? ""}
              onSave={setNote}
            />
          </section>

          <RelatedSection highlightId={highlight._id} />
        </article>
      </div>
    </div>
  );
}
