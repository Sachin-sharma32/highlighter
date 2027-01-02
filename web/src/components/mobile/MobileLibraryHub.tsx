import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import {
  Archive,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Folder,
  Globe,
  Highlighter,
  Plus,
  Scissors,
  StickyNote,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useAppStore } from "@/store";
import { collectionPath, domainPath, tagPath } from "@/lib/routes";
import { friendlyErrorMessage } from "@/lib/errors";
import { BrandMark } from "@/components/BrandMark";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import {
  IosLargeTitle,
  IosNavBar,
  IosRootUtilities,
  useCollapsibleTitle,
} from "@/components/mobile/IosNavBar";
import { IosInsetGroup, IosInsetRow } from "@/components/mobile/IosInsetGroup";
import { IosSheet } from "@/components/mobile/IosSheet";
import { IosSwipeRow } from "@/components/mobile/IosSwipeRow";

type LibCollection = {
  _id: Id<"collections">;
  name: string;
};

type LibHighlight = {
  _id: Id<"highlights">;
  collectionId?: Id<"collections">;
  collectionIds?: Id<"collections">[];
  note?: string;
  tags?: string[];
  url: string;
  sourceType?: "web" | "youtube";
};

type LibNote = {
  _id: Id<"notes">;
  collectionId?: Id<"collections">;
};

function isHighlightInCollection(
  h: LibHighlight,
  colId: Id<"collections">,
): boolean {
  if (h.collectionId === colId) return true;
  return Array.isArray(h.collectionIds) && h.collectionIds.includes(colId);
}

function isHighlightUncollected(h: LibHighlight): boolean {
  return !h.collectionId && (!h.collectionIds || h.collectionIds.length === 0);
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Native iOS Library Hub (`/library` on mobile):
 * Replaces the desktop off-canvas sidebar drawer with an Apple Notes / Files–style
 * Inset Grouped root holding Smart Folders, Collections, Tags, Domains, and Archive.
 */
export function MobileLibraryHub() {
  const navigate = useNavigate();
  const connection = useConvexConnectionState();
  const { setActiveCollection, setActiveTag, setActiveDomain } = useAppStore();
  const { sentinelRef, collapsed } = useCollapsibleTitle();

  const collections = (useQuery(api.collections.list) ?? []) as LibCollection[];
  const allNotes = (useQuery(api.notes.list, {}) ?? []) as LibNote[];
  const rawHighlights = useQuery(api.highlights.list, {});
  const allHighlights = useMemo(
    () => (rawHighlights ?? []) as LibHighlight[],
    [rawHighlights],
  );
  const archiveCount = useQuery(api.archive.count)?.total ?? 0;

  const createCollection = useMutation(api.collections.create);
  const removeCollection = useMutation(api.collections.remove);

  const [newColOpen, setNewColOpen] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [creating, setCreating] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const [domainsExpanded, setDomainsExpanded] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<LibCollection | null>(
    null,
  );

  const inboxCount = useMemo(
    () => allHighlights.filter(isHighlightUncollected).length,
    [allHighlights],
  );
  const annotatedCount = useMemo(
    () => allHighlights.filter((h) => h.note && h.note.trim()).length,
    [allHighlights],
  );
  const youtubeCount = useMemo(
    () => allHighlights.filter((h) => h.sourceType === "youtube").length,
    [allHighlights],
  );

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const h of allHighlights) {
      for (const tag of h.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ tag, count }));
  }, [allHighlights]);

  const domains = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of allHighlights) {
      const d = hostnameOf(h.url);
      map.set(d, (map.get(d) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([domain, count]) => ({ domain, count }));
  }, [allHighlights]);

  function openCollection(id: Id<"collections"> | "inbox" | "all" | "notes") {
    setActiveCollection(id);
    navigate(collectionPath(id));
  }

  function openTag(tag: string) {
    setActiveTag(tag);
    navigate(tagPath(tag));
  }

  function openDomain(domain: string) {
    setActiveDomain(domain);
    navigate(domainPath(domain));
  }

  async function handleCreateCollection(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = newColName.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      await createCollection({ name: clean });
      toast.success("Collection created");
      setNewColName("");
      setNewColOpen(false);
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Couldn’t create that collection."),
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteCollection(col: LibCollection) {
    try {
      await removeCollection({ id: col._id });
      toast.success("Collection moved to Archive");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Couldn’t delete that collection."),
      );
    }
  }

  return (
    <div
      data-testid="mobile-library-hub"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ios-grouped-canvas)]"
    >
      <IosNavBar
        title="Library"
        collapsed={collapsed}
        transparentWhenExpanded
        left={
          <div className="flex items-center gap-2">
            <BrandMark size={24} />
            <span
              title={connection.isWebSocketConnected ? "Synced" : "Connecting…"}
              className={`h-2 w-2 rounded-full ${
                connection.isWebSocketConnected
                  ? "bg-hl-sage-ink/80"
                  : "animate-pulse bg-amber-500"
              }`}
            />
          </div>
        }
        right={<IosRootUtilities />}
      />

      <div
        data-ios-scroll-root
        className="ios-scroll pb-ios-tabbar min-h-0 flex-1 overflow-y-auto"
      >
        <IosLargeTitle
          title="Library"
          showSearch
          searchPlaceholder="Search highlights, notes, books…"
          sentinelRef={sentinelRef}
        />

        <div className="space-y-6 px-4 pt-1">
          {/* Smart Folders */}
          <IosInsetGroup title="Highlights">
            <IosInsetRow
              icon={<Highlighter size={16} />}
              iconBg="bg-hl-amber text-hl-amber-ink"
              label="Inbox"
              subtitle="Uncollected captures"
              value={inboxCount || undefined}
              chevron
              testId="mobile-library-inbox"
              onClick={() => openCollection("inbox")}
            />
            <IosInsetRow
              icon={<BookOpen size={16} />}
              iconBg="bg-accent-tint text-accent-2"
              label="All Highlights"
              subtitle={
                youtubeCount > 0
                  ? `${youtubeCount} YouTube clip${youtubeCount === 1 ? "" : "s"} included`
                  : undefined
              }
              value={allHighlights.length || undefined}
              chevron
              testId="mobile-library-all"
              onClick={() => openCollection("all")}
            />
            <IosInsetRow
              icon={<StickyNote size={16} />}
              iconBg="bg-hl-sage text-hl-sage-ink"
              label="Annotated"
              subtitle="Highlights with marginal notes"
              value={annotatedCount || undefined}
              chevron
              showDivider={false}
              testId="mobile-library-annotated"
              onClick={() => openCollection("notes")}
            />
          </IosInsetGroup>

          {/* Collections */}
          <IosInsetGroup
            title="Collections"
            headerRight={
              <button
                type="button"
                data-testid="mobile-new-collection-button"
                onClick={() => setNewColOpen(true)}
                className="ios-chrome inline-flex min-h-[32px] items-center gap-1 rounded-full px-2 text-[13px] font-medium text-accent-2 active:opacity-60"
              >
                <Plus size={14} strokeWidth={2.4} />
                New
              </button>
            }
            footer={
              collections.length > 0
                ? "Swipe left on a collection to move it to Recently Deleted."
                : undefined
            }
          >
            {collections.length === 0 ? (
              <div className="px-4 py-6 text-center">
                <p className="m-0 text-[14px] text-ink-3">No collections yet</p>
                <button
                  type="button"
                  onClick={() => setNewColOpen(true)}
                  className="mt-2 inline-flex min-h-[36px] items-center gap-1 text-[14px] font-medium text-accent-2 active:opacity-60"
                >
                  <Plus size={15} /> Create a collection
                </button>
              </div>
            ) : (
              collections.map((col, idx) => {
                const count =
                  allHighlights.filter((h) =>
                    isHighlightInCollection(h, col._id),
                  ).length +
                  allNotes.filter((n) => n.collectionId === col._id).length;
                return (
                  <IosSwipeRow
                    key={col._id}
                    rightAction={{
                      label: "Archive",
                      icon: <Trash2 size={16} />,
                      bgClassName: "bg-red-500",
                      onTrigger: () => setPendingDelete(col),
                    }}
                  >
                    <IosInsetRow
                      icon={<Folder size={16} />}
                      iconBg="bg-hl-sky text-hl-sky-ink"
                      label={col.name}
                      value={count || undefined}
                      chevron
                      showDivider={idx < collections.length - 1}
                      testId={`mobile-collection-item-${col._id}`}
                      onClick={() => openCollection(col._id)}
                    />
                  </IosSwipeRow>
                );
              })
            )}
          </IosInsetGroup>

          {/* Tags */}
          {allTags.length > 0 && (
            <IosInsetGroup
              title="Tags"
              headerRight={
                allTags.length > 12 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllTags((v) => !v)}
                    className="ios-chrome min-h-[32px] px-2 text-[13px] font-medium text-accent-2 active:opacity-60"
                  >
                    {showAllTags ? "Show less" : `All ${allTags.length}`}
                  </button>
                ) : undefined
              }
            >
              <div className="flex flex-wrap gap-2 p-3.5">
                {(showAllTags ? allTags : allTags.slice(0, 12)).map(
                  ({ tag, count }) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => openTag(tag)}
                      className="ios-chrome inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-rule bg-paper-2 px-3 text-[13px] font-medium text-ink-2 transition-transform active:scale-95 active:bg-accent-tint"
                    >
                      <span>#{tag}</span>
                      <span className="font-mono text-[11px] tabular-nums text-ink-4">
                        {count}
                      </span>
                    </button>
                  ),
                )}
              </div>
            </IosInsetGroup>
          )}

          {/* Sources / Domains */}
          {domains.length > 0 && (
            <IosInsetGroup title="Sources">
              <IosInsetRow
                icon={<Globe size={16} />}
                iconBg="bg-hl-violet text-hl-violet-ink"
                label="Browse by Domain"
                value={domains.length}
                trailing={
                  domainsExpanded ? (
                    <ChevronDown size={16} className="text-ink-4" />
                  ) : (
                    <ChevronRight size={16} className="text-ink-4" />
                  )
                }
                showDivider={domainsExpanded}
                onClick={() => setDomainsExpanded((v) => !v)}
              />
              {domainsExpanded &&
                domains.map(({ domain, count }, idx) => (
                  <IosInsetRow
                    key={domain}
                    icon={
                      domain.includes("youtube") ? (
                        <Scissors size={14} />
                      ) : (
                        <Globe size={14} />
                      )
                    }
                    iconBg="bg-paper-2 text-ink-3"
                    label={domain}
                    value={count}
                    chevron
                    showDivider={idx < domains.length - 1}
                    onClick={() => openDomain(domain)}
                  />
                ))}
            </IosInsetGroup>
          )}

          {/* Recently Deleted (Archive) */}
          <IosInsetGroup title="Storage">
            <IosInsetRow
              icon={<Archive size={16} />}
              iconBg="bg-hl-rose text-hl-rose-ink"
              label="Recently Deleted"
              subtitle="Auto-deletes after retention period"
              value={archiveCount || undefined}
              chevron
              showDivider={false}
              testId="mobile-library-archive"
              onClick={() => navigate("/archive")}
            />
          </IosInsetGroup>
        </div>
      </div>

      {/* New Collection iOS Sheet */}
      <IosSheet
        open={newColOpen}
        onOpenChange={setNewColOpen}
        title="New Collection"
        keyboardAware
        leftAction={
          <button
            type="button"
            onClick={() => setNewColOpen(false)}
            className="min-h-[36px] text-[15px] text-ink-3 active:opacity-60"
          >
            Cancel
          </button>
        }
        rightAction={
          <button
            type="button"
            disabled={!newColName.trim() || creating}
            onClick={() => void handleCreateCollection()}
            data-testid="mobile-create-collection-submit"
            className="min-h-[36px] text-[15px] font-semibold text-accent-2 disabled:opacity-40 active:opacity-60"
          >
            Create
          </button>
        }
      >
        <form
          onSubmit={(e) => void handleCreateCollection(e)}
          className="p-4 pb-6"
        >
          <div className="overflow-hidden rounded-[12px] border border-rule bg-paper px-3.5 py-2.5">
            <input
              autoFocus
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              placeholder="e.g. Attention economy"
              data-testid="mobile-new-collection-input"
              className="w-full bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-4"
            />
          </div>
          <p className="mt-2.5 px-1 text-[12.5px] leading-relaxed text-ink-4">
            Group related web highlights, YouTube clips, notes, and whiteboards
            together.
          </p>
        </form>
      </IosSheet>

      <ConfirmDeleteDialog
        open={Boolean(pendingDelete)}
        title="Move collection to Archive?"
        description={`“${pendingDelete?.name ?? "This collection"}” will move to Recently Deleted. Highlights and notes inside it remain safe and ungrouped.`}
        confirmLabel="Move to Archive"
        onOpenChange={(open) => !open && setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          await handleDeleteCollection(pendingDelete);
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
