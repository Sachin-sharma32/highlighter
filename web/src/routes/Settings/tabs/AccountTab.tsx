import { useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import {
  Check,
  Download,
  FileJson,
  Link2,
  LogOut,
  Sparkles,
  Trash2,
  User,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { Button } from "@/components/ui/button";
import { LocalStorageSection } from "@/components/LocalStorageSection";
import { lexicalJsonToMarkdown } from "@/lib/lexicalToMarkdown";
import { friendlyErrorMessage } from "@/lib/errors";
import { SettingRow } from "../components/SettingRow";

function downloadFile(filename: string, contents: string, mime: string) {
  const blob = new Blob([contents], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AccountTab({
  user,
  onConnect,
  onSignOut,
}: {
  user: { name?: string; email?: string } | null | undefined;
  onConnect: () => void;
  onSignOut: () => void;
}) {
  const convex = useConvex();
  const usage = useQuery(api.billing.getUsage);
  const { setPricingModalOpen, closeSettings } = useAppStore();
  const sessions = useQuery(api.extensionAuth.listSessions) ?? [];
  const revokeSession = useMutation(api.extensionAuth.revokeSession);
  const [exporting, setExporting] = useState(false);

  const usedUnits = usage ? (usage.units ?? usage.count) : 0;
  const usageLimit = usage?.limit ?? 100;
  const usagePct =
    usage && usage.plan !== "premium"
      ? Math.min(100, Math.round((usedUnits / Math.max(1, usageLimit)) * 100))
      : 0;
  const isUsageHigh = usagePct >= 80;

  async function fetchExportData() {
    const [highlights, notes, collections, todos, bookHighlights] =
      await Promise.all([
        convex.query(api.highlights.list, {}),
        convex.query(api.notes.exportAll, {}),
        convex.query(api.collections.list, {}),
        convex.query(api.todos.list, {}),
        convex.query(api.books.listAllHighlights, {}),
      ]);
    return { highlights, notes, collections, todos, bookHighlights };
  }

  async function handleExportJson() {
    if (exporting) return;
    setExporting(true);
    try {
      const { highlights, notes, collections, todos, bookHighlights } =
        await fetchExportData();
      const stamp = new Date().toISOString().slice(0, 10);
      const payload = {
        exportedAt: new Date().toISOString(),
        collections,
        highlights,
        notes,
        bookHighlights,
        todos,
      };
      downloadFile(
        `marginalia-backup-${stamp}.json`,
        JSON.stringify(payload, null, 2),
        "application/json",
      );
      toast.success("Downloaded JSON backup");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t export JSON backup."));
    } finally {
      setExporting(false);
    }
  }

  async function handleExportMarkdown() {
    if (exporting) return;
    setExporting(true);
    try {
      const { highlights, notes, todos, bookHighlights } =
        await fetchExportData();
      const stamp = new Date().toISOString().slice(0, 10);
      const lines: string[] = [
        `# Marginalia Export (${stamp})`,
        "",
        `## Highlights (${highlights.length})`,
        "",
      ];
      for (const h of highlights) {
        lines.push(`### ${h.title}`);
        lines.push(`Source: ${h.url}`);
        if (h.tags.length > 0)
          lines.push(`Tags: ${h.tags.map((t) => `#${t}`).join(" ")}`);
        lines.push("");
        lines.push(`> ${h.text.replace(/\n/g, "\n> ")}`);
        if (h.note?.trim()) {
          lines.push("");
          lines.push(`**Note:** ${h.note.trim()}`);
        }
        lines.push("");
      }

      lines.push(`## Book Highlights (${bookHighlights.length})`, "");
      for (const bh of bookHighlights) {
        lines.push(`### ${bh.bookTitle} — ${bh.chapterTitle}`);
        lines.push(`> ${bh.text.replace(/\n/g, "\n> ")}`);
        if (bh.note?.trim()) {
          lines.push("");
          lines.push(`**Note:** ${bh.note.trim()}`);
        }
        lines.push("");
      }

      lines.push(`## Notes (${notes.length})`, "");
      for (const n of notes) {
        lines.push(
          `### ${n.title}${n.type === "whiteboard" ? " (Whiteboard)" : ""}`,
        );
        if (n.type === "whiteboard") {
          lines.push("_Excalidraw canvas — included in JSON backup._");
        } else {
          const md = lexicalJsonToMarkdown(n.content, n.type);
          if (md) lines.push(md);
        }
        lines.push("");
      }

      lines.push(`## Tasks (${todos.length})`, "");
      for (const t of todos) {
        lines.push(
          `- [${t.done ? "x" : " "}] ${t.text}${t.link ? ` (${t.link})` : ""}`,
        );
      }
      lines.push("");

      downloadFile(
        `marginalia-export-${stamp}.md`,
        lines.join("\n"),
        "text/markdown",
      );
      toast.success("Downloaded Markdown export");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t export Markdown."));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <h1 className="mb-2 font-display text-3xl font-semibold">Account</h1>
      <p className="mb-8 text-sm leading-6 text-ink-3">
        Manage your Marginalia identity, connected extensions, and library
        exports.
      </p>
      <div className="flex flex-col gap-3">
        <SettingRow
          icon={<User size={16} />}
          title={user?.name ?? "User"}
          description={user?.email ?? "Signed in"}
        >
          <Check size={16} className="text-accent-2" />
        </SettingRow>

        {/* Plan & Usage limits */}
        {usage && (
          <div
            data-testid="settings-usage-card"
            className={`rounded-xl border p-4 ${
              usage.plan !== "premium" && isUsageHigh
                ? "border-hl-rose-ink/35 bg-[color-mix(in_oklab,var(--paper-2),oklch(60%_0.2_20)_8%)]"
                : "border-rule bg-paper-2/50"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-ink">
                    Plan &amp; usage
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] ${
                      usage.plan === "premium"
                        ? "border-accent/40 bg-accent-tint text-accent-2"
                        : "border-rule bg-paper text-ink-3"
                    }`}
                  >
                    {usage.plan === "premium" ? "Premium" : "Free plan"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-ink-3">
                  {usage.plan === "premium"
                    ? "Unlimited highlights, notes, books, and cloud sync."
                    : `${usedUnits} of ${usageLimit} free library units used.`}
                </p>
              </div>
              {usage.plan !== "premium" ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    closeSettings();
                    setPricingModalOpen(true);
                  }}
                  className="h-8 gap-1.5 rounded-lg bg-accent-2 px-3 text-xs font-medium text-paper hover:brightness-110"
                >
                  <Zap size={12} /> Upgrade to Premium
                </Button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-paper px-2.5 py-1 font-mono text-[10px] text-accent-2">
                  <Sparkles size={11} /> Unlimited
                </span>
              )}
            </div>

            {usage.plan !== "premium" && (
              <div className="mt-3.5 space-y-1.5">
                <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                  <span
                    className={
                      isUsageHigh
                        ? "font-medium text-hl-rose-ink"
                        : "text-ink-3"
                    }
                  >
                    {usedUnits} / {usageLimit} units
                  </span>
                  <span
                    className={
                      isUsageHigh
                        ? "font-medium text-hl-rose-ink"
                        : "text-ink-4"
                    }
                  >
                    {usagePct}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-rule">
                  <div
                    className={`h-full rounded-full transition-[width] duration-500 ease-out ${
                      isUsageHigh ? "bg-hl-rose-ink" : "bg-hl-sage-ink"
                    }`}
                    style={{ width: `${usagePct}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <SettingRow
          icon={<Link2 size={16} />}
          title="Browser extension"
          description="Generate a pairing code or reconnect the Chrome or Edge extension."
        >
          <Button variant="outline" className="h-8 text-xs" onClick={onConnect}>
            Connect
          </Button>
        </SettingRow>

        {/* Desktop-only Local-First SQLite Mirror, Markdown Vault & Automatic Backups */}
        <LocalStorageSection userEmail={user?.email} />

        {/* Export Hub */}
        <div className="rounded-xl border border-rule bg-paper-2/50 p-4">
          <div className="mb-1 text-sm font-medium text-ink">
            Export library
          </div>
          <p className="mb-3 text-xs text-ink-3">
            Download your highlights, book highlights, notes, whiteboards,
            collections, and tasks.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={exporting}
              onClick={() => void handleExportMarkdown()}
              className="h-8 gap-1.5 text-xs"
            >
              <Download size={12} /> Export Markdown
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={exporting}
              onClick={() => void handleExportJson()}
              className="h-8 gap-1.5 text-xs"
            >
              <FileJson size={12} /> Full JSON backup
            </Button>
          </div>
        </div>

        {/* Connected extension sessions */}
        {sessions.length > 0 && (
          <div className="rounded-xl border border-rule bg-paper-2/50 p-4">
            <div className="mb-2 text-sm font-medium text-ink">
              Paired extension sessions ({sessions.length})
            </div>
            <ul className="space-y-2">
              {sessions.map((s) => (
                <li
                  key={s._id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-rule bg-paper px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink">
                      {s.deviceLabel}
                    </div>
                    <div className="font-mono text-[10px] text-ink-4">
                      {s.prefix} · Paired{" "}
                      {new Date(s.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void revokeSession({ id: s._id })
                        .then(() => toast.success("Extension session revoked"))
                        .catch((err) =>
                          toast.error(
                            friendlyErrorMessage(
                              err,
                              "Couldn’t revoke session.",
                            ),
                          ),
                        );
                    }}
                    className="h-7 gap-1 text-[11px] text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400"
                  >
                    <Trash2 size={12} /> Revoke
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <SettingRow
          icon={<LogOut size={16} />}
          title="Sign out"
          description="End this dashboard session on the current device."
        >
          <Button
            variant="outline"
            className="h-8 text-xs text-red-600 dark:text-red-400"
            onClick={onSignOut}
          >
            Sign out
          </Button>
        </SettingRow>
      </div>
    </>
  );
}
