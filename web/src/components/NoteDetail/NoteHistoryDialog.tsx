import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { BookmarkPlus, Clock, History, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { SimpleMarkdown } from "@/components/SimpleMarkdown";
import { lexicalJsonToMarkdown } from "@/lib/lexicalToMarkdown";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type VersionReason = "auto" | "manual" | "pre_restore";

function reasonLabel(reason: VersionReason): string {
  if (reason === "manual") return "Checkpoint";
  if (reason === "pre_restore") return "Before restore";
  return "Auto-saved";
}

function formatVersionTime(ts: number): string {
  const date = new Date(ts);
  const diffMin = Math.round((Date.now() - ts) / 60_000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) {
    return `${diffHr}h ago · ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  }
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function countWhiteboardElements(raw: string): number {
  try {
    const parsed = JSON.parse(raw) as { elements?: unknown[] };
    return Array.isArray(parsed.elements) ? parsed.elements.length : 0;
  } catch {
    return 0;
  }
}

export function NoteHistoryDialog({
  open,
  onOpenChange,
  noteId,
  noteType,
  currentTitle,
  getLatestContent,
  onRestored,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  noteId: Id<"notes">;
  noteType: "note" | "whiteboard";
  currentTitle: string;
  getLatestContent: () => string;
  onRestored: (restored: { title: string; content: string }) => void;
}) {
  const versions = useQuery(api.notes.listVersions, open ? { noteId } : "skip");
  const saveCheckpoint = useMutation(api.notes.saveVersionCheckpoint);
  const restoreVersion = useMutation(api.notes.restoreVersion);

  const [selectedId, setSelectedId] = useState<Id<"noteVersions"> | null>(null);
  const [savingCheckpoint, setSavingCheckpoint] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (!versions || versions.length === 0) {
      setSelectedId(null);
      return;
    }
    setSelectedId((prev) =>
      prev && versions.some((v) => v._id === prev) ? prev : versions[0]._id,
    );
  }, [open, versions]);

  const selectedVersion = useQuery(
    api.notes.getVersion,
    open && selectedId ? { versionId: selectedId } : "skip",
  );

  async function handleSaveCheckpoint() {
    setSavingCheckpoint(true);
    try {
      const id = await saveCheckpoint({
        noteId,
        title: currentTitle,
        content: getLatestContent(),
      });
      setSelectedId(id);
      toast.success("Version checkpoint saved");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save checkpoint."));
    } finally {
      setSavingCheckpoint(false);
    }
  }

  async function handleRestore() {
    if (!selectedVersion || restoring) return;
    setRestoring(true);
    try {
      const restored = await restoreVersion({
        noteId,
        versionId: selectedVersion._id,
      });
      onRestored({ title: restored.title, content: restored.content });
      toast.success(
        "Restored version (your previous state was saved automatically)",
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not restore version."));
    } finally {
      setRestoring(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[78vh] max-w-4xl flex-col gap-0 overflow-hidden bg-paper p-0 font-ui">
        <DialogHeader className="shrink-0 border-b border-rule px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3 pr-7">
            <div>
              <DialogTitle className="flex items-center gap-2 font-display text-lg font-medium text-ink">
                <History size={16} className="text-accent-2" />
                Version History
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-xs text-ink-3">
                Snapshots are saved automatically as you edit. Restoring always
                keeps a backup of your current version.
              </DialogDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={savingCheckpoint}
              onClick={() => void handleSaveCheckpoint()}
              className="h-8 gap-1.5 text-xs"
            >
              {savingCheckpoint ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <BookmarkPlus size={12} />
              )}
              Save checkpoint
            </Button>
          </div>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[270px_1fr]">
          {/* Left rail: revision timeline */}
          <div className="overflow-y-auto border-b border-rule bg-paper-2/40 p-2.5 md:border-b-0 md:border-r">
            {versions === undefined ? (
              <div className="flex items-center justify-center py-10 text-xs text-ink-4">
                <Loader2 size={14} className="mr-2 animate-spin" />
                Loading versions…
              </div>
            ) : versions.length === 0 ? (
              <div className="px-3 py-10 text-center text-xs leading-relaxed text-ink-4">
                No past versions recorded yet. Keep editing or click{" "}
                <strong className="text-ink-2">Save checkpoint</strong> above to
                pin a snapshot now.
              </div>
            ) : (
              <div className="space-y-1">
                {versions.map((ver) => {
                  const active = ver._id === selectedId;
                  return (
                    <button
                      key={ver._id}
                      type="button"
                      onClick={() => setSelectedId(ver._id)}
                      className={cn(
                        "flex w-full flex-col gap-1 rounded-md border px-3 py-2 text-left transition-colors",
                        active
                          ? "border-accent/45 bg-paper text-ink shadow-paper-1"
                          : "border-transparent text-ink-3 hover:bg-paper/70 hover:text-ink",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wider",
                            ver.reason === "manual"
                              ? "bg-accent-tint text-accent-2"
                              : ver.reason === "pre_restore"
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-paper-2 text-ink-4",
                          )}
                        >
                          {reasonLabel(ver.reason)}
                        </span>
                        {noteType === "note" && (
                          <span className="font-mono text-[10px] text-ink-4">
                            {ver.wordCount}w
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 text-[11px] font-medium text-ink">
                        <Clock size={10} className="shrink-0 text-ink-4" />
                        <span className="truncate">
                          {formatVersionTime(ver.createdAt)}
                        </span>
                      </div>
                      <div className="line-clamp-1 text-[11px] text-ink-3">
                        {ver.title}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right pane: snapshot preview + restore CTA */}
          <div className="flex min-h-0 flex-col">
            {selectedVersion ? (
              <>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rule bg-paper-2/30 px-5 py-3">
                  <div className="min-w-0">
                    <div className="truncate font-display text-base font-medium text-ink">
                      {selectedVersion.title}
                    </div>
                    <div className="font-mono text-[10.5px] text-ink-4">
                      {new Date(selectedVersion.createdAt).toLocaleString()} ·{" "}
                      {reasonLabel(selectedVersion.reason)}
                      {noteType === "note"
                        ? ` · ${selectedVersion.wordCount} words`
                        : ` · ${countWhiteboardElements(selectedVersion.content)} canvas elements`}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={restoring}
                    onClick={() => void handleRestore()}
                    className="h-8 gap-1.5 bg-ink text-xs text-paper hover:bg-ink-2"
                  >
                    {restoring ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <RotateCcw size={12} />
                    )}
                    Restore this version
                  </Button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                  {noteType === "whiteboard" ? (
                    <div className="rounded-lg border border-rule bg-paper-2 p-5 text-xs leading-relaxed text-ink-2">
                      Whiteboard snapshot with{" "}
                      <strong>
                        {countWhiteboardElements(selectedVersion.content)}
                      </strong>{" "}
                      saved elements. Click{" "}
                      <strong>Restore this version</strong> to load this canvas
                      state back into your whiteboard (your current canvas will
                      be backed up automatically first).
                    </div>
                  ) : (
                    <SimpleMarkdown
                      content={
                        lexicalJsonToMarkdown(
                          selectedVersion.content,
                          noteType,
                        ) || "_Empty note_"
                      }
                    />
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-6 text-xs text-ink-4">
                Select a snapshot on the left to preview or restore it.
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
