import { useMutation, useQuery } from "convex/react";
import {
  Check,
  Download,
  FileJson,
  Link2,
  LogOut,
  Trash2,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { previewFromContent } from "@/lib/noteContent";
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
  const sessions = useQuery(api.extensionAuth.listSessions) ?? [];
  const revokeSession = useMutation(api.extensionAuth.revokeSession);
  const highlights = useQuery(api.highlights.list, {});
  const notes = useQuery(api.notes.list, {});
  const collections = useQuery(api.collections.list);
  const todos = useQuery(api.todos.list);
  const bookHighlights = useQuery(api.books.listAllHighlights);

  const exportReady =
    highlights !== undefined &&
    notes !== undefined &&
    collections !== undefined &&
    todos !== undefined &&
    bookHighlights !== undefined;

  function handleExportJson() {
    if (!exportReady) return;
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
  }

  function handleExportMarkdown() {
    if (!exportReady) return;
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
        const preview = previewFromContent(n.content);
        if (preview) lines.push(preview);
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
        <SettingRow
          icon={<Link2 size={16} />}
          title="Browser extension"
          description="Generate a pairing code or reconnect the Chrome or Edge extension."
        >
          <Button variant="outline" className="h-8 text-xs" onClick={onConnect}>
            Connect
          </Button>
        </SettingRow>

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
              disabled={!exportReady}
              onClick={handleExportMarkdown}
              className="h-8 gap-1.5 text-xs"
            >
              <Download size={12} /> Export Markdown
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!exportReady}
              onClick={handleExportJson}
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
