import { useCallback, useEffect, useState } from "react";
import { useConvex } from "convex/react";
import {
  Archive,
  Database,
  ExternalLink,
  FolderOpen,
  FolderSync,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  createLocalBackup,
  exportMarkdownVault,
  getOfflineStorageStatus,
  isDesktopApp,
  openLocalFolder,
  pickBackupFolder,
  pickVaultExportFolder,
  setDesktopStorageConfig,
  syncOfflineMirror,
  type OfflineLibrarySnapshot,
  type OfflineStorageStatus,
} from "@/lib/desktop";
import {
  buildOfflineLibrarySnapshot,
  formatRelativeSyncTime,
  notifyOfflineMirrorSynced,
  OFFLINE_MIRROR_SYNCED_EVENT,
  openOfflineLibraryViewer,
} from "@/lib/desktopStorage";
import { formatWatchFolderLabel } from "@/lib/desktopBooks";
import { formatCacheSize } from "@/lib/desktopFlashcards";
import { friendlyErrorMessage } from "@/lib/errors";

export function LocalStorageSection({
  userEmail,
}: {
  userEmail?: string | null;
}) {
  const runningInDesktop = isDesktopApp();
  const convex = useConvex();
  const [status, setStatus] = useState<OfflineStorageStatus | null>(null);
  const [syncingMirror, setSyncingMirror] = useState(false);
  const [exportingVault, setExportingVault] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  const refreshStatus = useCallback(async () => {
    if (!runningInDesktop) return;
    const next = await getOfflineStorageStatus();
    setStatus(next);
  }, [runningInDesktop]);

  useEffect(() => {
    if (!runningInDesktop) return;
    void refreshStatus();
    const onSynced = () => void refreshStatus();
    window.addEventListener(OFFLINE_MIRROR_SYNCED_EVENT, onSynced);
    return () =>
      window.removeEventListener(OFFLINE_MIRROR_SYNCED_EVENT, onSynced);
  }, [refreshStatus, runningInDesktop]);

  if (!runningInDesktop) return null;

  async function fetchSnapshot(): Promise<OfflineLibrarySnapshot> {
    const [highlights, notes, collections, todos, bookHighlights] =
      await Promise.all([
        convex.query(api.highlights.list, {}),
        convex.query(api.notes.exportAll, {}),
        convex.query(api.collections.list, {}),
        convex.query(api.todos.list, {}),
        convex.query(api.books.listAllHighlights, {}),
      ]);
    return buildOfflineLibrarySnapshot({
      userEmail,
      highlights,
      notes,
      bookHighlights,
      todos,
      collections,
    });
  }

  async function handleSyncMirror() {
    if (syncingMirror) return;
    setSyncingMirror(true);
    try {
      const snapshot = await fetchSnapshot();
      await syncOfflineMirror(snapshot);
      notifyOfflineMirrorSynced();
      await refreshStatus();
      toast.success("Local SQLite offline mirror updated");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not sync local SQLite mirror."),
      );
    } finally {
      setSyncingMirror(false);
    }
  }

  async function handlePickVaultFolder() {
    try {
      const cfg = await pickVaultExportFolder();
      if (cfg) {
        await refreshStatus();
        toast.success(
          `Connected vault folder ${formatWatchFolderLabel(cfg.vaultFolderPath)}`,
        );
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not select vault folder."));
    }
  }

  async function handleExportVault() {
    if (exportingVault) return;
    setExportingVault(true);
    try {
      const snapshot = await fetchSnapshot();
      const res = await exportMarkdownVault(snapshot);
      await refreshStatus();
      toast.success(
        `Vault synced (${res.filesWritten} updated, ${res.filesUnchanged} unchanged)`,
      );
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not export Markdown vault."),
      );
    } finally {
      setExportingVault(false);
    }
  }

  async function handlePickBackupFolder() {
    try {
      const cfg = await pickBackupFolder();
      if (cfg) {
        await refreshStatus();
        toast.success("Updated local backup folder");
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not select backup folder."));
    }
  }

  async function handleCreateBackup() {
    if (backingUp) return;
    setBackingUp(true);
    try {
      const snapshot = await fetchSnapshot();
      const entry = await createLocalBackup(snapshot);
      await refreshStatus();
      toast.success(`Saved local backup (${formatCacheSize(entry.sizeBytes)})`);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not create local backup."));
    } finally {
      setBackingUp(false);
    }
  }

  const mirror = status?.mirror;
  const cfg = status?.config;

  return (
    <div
      data-testid="desktop-local-storage-section"
      className="space-y-3 rounded-xl border border-rule bg-paper-2/50 p-4"
    >
      <div>
        <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
          <Database size={14} className="text-accent" />
          Local-First Offline Mode &amp; Native Storage
        </div>
        <p className="mt-0.5 text-xs text-ink-3">
          Mirror your library into a local SQLite database for instant offline
          reading/search, sync clean Markdown files directly into an Obsidian
          vault, and keep automatic daily JSON backups on disk.
        </p>
      </div>

      {/* 1. SQLite Offline Mirror */}
      <div className="rounded-lg border border-rule bg-paper p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-ink">
              SQLite Offline Mirror
            </div>
            <p className="mt-0.5 text-[11px] text-ink-3">
              {mirror
                ? `${mirror.highlightCount} highlights · ${mirror.noteCount} notes · ${mirror.bookHighlightCount} book quotes · ${mirror.todoCount} tasks (${formatCacheSize(mirror.dbSizeBytes)}) · ${formatRelativeSyncTime(mirror.lastSyncedAt)}`
                : "Loading local mirror stats…"}
            </p>
            {mirror && mirror.pendingOutboxCount > 0 && (
              <p className="mt-0.5 font-mono text-[10.5px] text-amber-700 dark:text-amber-300">
                {mirror.pendingOutboxCount} offline capture
                {mirror.pendingOutboxCount === 1 ? "" : "s"} queued to sync
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => openOfflineLibraryViewer()}
              className="h-7 gap-1 text-[11px]"
            >
              Browse offline
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={syncingMirror}
              onClick={() => void handleSyncMirror()}
              className="h-7 gap-1 text-[11px]"
            >
              {syncingMirror ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <RefreshCw size={11} />
              )}
              Sync now
            </Button>
          </div>
        </div>
      </div>

      {/* 2. Markdown / Obsidian Vault Export */}
      <div className="space-y-2.5 rounded-lg border border-rule bg-paper p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <FolderSync size={12} className="text-ink-4" />
              Obsidian / Markdown Vault Sync
            </div>
            <p className="mt-0.5 text-[11px] text-ink-3">
              {cfg?.vaultFolderPath ? (
                <span title={cfg.vaultFolderPath} className="font-mono">
                  {formatWatchFolderLabel(cfg.vaultFolderPath, 3)}
                  {cfg.lastVaultExportAt
                    ? ` · Synced ${formatRelativeSyncTime(cfg.lastVaultExportAt)}`
                    : ""}
                </span>
              ) : (
                "Export Notes, Highlights, Books, and Tasks as clean Markdown files with YAML frontmatter."
              )}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {cfg?.vaultFolderPath ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={exportingVault}
                  onClick={() => void handleExportVault()}
                  className="h-7 gap-1 text-[11px]"
                >
                  {exportingVault ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <FolderSync size={11} />
                  )}
                  Sync vault
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void openLocalFolder(cfg.vaultFolderPath!)}
                  title="Open vault folder in Explorer"
                  className="h-7 gap-1 px-2 text-[11px]"
                >
                  <ExternalLink size={11} />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handlePickVaultFolder()}
                  className="h-7 px-2 text-[11px]"
                >
                  Change
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void setDesktopStorageConfig({
                      vaultFolderPath: "",
                      autoVaultSync: false,
                    }).then(() => {
                      void refreshStatus();
                      toast.success("Disconnected Markdown vault folder");
                    });
                  }}
                  aria-label="Disconnect vault folder"
                  className="h-7 w-7 p-0 text-ink-4 hover:text-ink"
                >
                  <X size={11} />
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handlePickVaultFolder()}
                className="h-7 gap-1.5 text-[11px]"
              >
                <FolderOpen size={11} />
                Choose vault folder
              </Button>
            )}
          </div>
        </div>

        {cfg?.vaultFolderPath && (
          <div className="flex items-center justify-between border-t border-rule/70 pt-2">
            <span className="text-[11px] text-ink-3">
              Auto-sync changed Markdown files on background mirror refresh
            </span>
            <Switch
              checked={cfg.autoVaultSync}
              onCheckedChange={(v) => {
                void setDesktopStorageConfig({ autoVaultSync: v }).then(() =>
                  refreshStatus(),
                );
              }}
              aria-label="Auto-sync Markdown vault"
            />
          </div>
        )}
      </div>

      {/* 3. Automatic Local Backups */}
      <div className="space-y-2.5 rounded-lg border border-rule bg-paper p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <Archive size={12} className="text-ink-4" />
              Automatic Local Backups
            </div>
            <p className="mt-0.5 text-[11px] text-ink-3">
              {status ? (
                <span title={status.effectiveBackupDir} className="font-mono">
                  {formatWatchFolderLabel(status.effectiveBackupDir, 2)} ·{" "}
                  {status.backups.length} snapshot
                  {status.backups.length === 1 ? "" : "s"}
                  {cfg?.lastBackupAt
                    ? ` · Last ${formatRelativeSyncTime(cfg.lastBackupAt)}`
                    : ""}
                </span>
              ) : (
                "Keep timestamped JSON snapshots automatically on your PC."
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={backingUp}
              onClick={() => void handleCreateBackup()}
              className="h-7 gap-1 text-[11px]"
            >
              {backingUp ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <Archive size={11} />
              )}
              Back up now
            </Button>
            {status?.effectiveBackupDir && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void openLocalFolder(status.effectiveBackupDir)}
                title="Open backups folder in Explorer"
                className="h-7 px-2 text-[11px]"
              >
                <ExternalLink size={11} />
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handlePickBackupFolder()}
              className="h-7 px-2 text-[11px]"
            >
              Folder
            </Button>
          </div>
        </div>

        {cfg && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule/70 pt-2">
            <span className="text-[11px] text-ink-3">
              Automatic daily backup
            </span>
            <div className="flex items-center gap-2">
              <select
                aria-label="Backup retention count"
                value={cfg.backupRetentionCount}
                onChange={(e) => {
                  void setDesktopStorageConfig({
                    backupRetentionCount: Number(e.target.value),
                  }).then(() => refreshStatus());
                }}
                className="h-7 rounded-md border border-rule bg-paper-2 px-2 font-mono text-[10.5px] text-ink outline-none"
              >
                <option value={5}>Keep 5</option>
                <option value={10}>Keep 10</option>
                <option value={20}>Keep 20</option>
              </select>
              <Switch
                checked={cfg.autoDailyBackup}
                onCheckedChange={(v) => {
                  void setDesktopStorageConfig({ autoDailyBackup: v }).then(
                    () => refreshStatus(),
                  );
                }}
                aria-label="Automatic daily backup"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
