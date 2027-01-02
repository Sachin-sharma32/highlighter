import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";
import {
  getDesktopShortcuts,
  isDesktopApp,
  resetDesktopShortcuts,
  subscribeDesktopShortcutsUpdated,
  updateDesktopShortcuts,
  type DesktopShortcuts,
} from "@/lib/desktop";
import {
  DEFAULT_DESKTOP_SHORTCUTS,
  parseShortcutFromKeyEvent,
  splitShortcutTokens,
} from "@/lib/desktopShortcuts";
import { cn } from "@/lib/utils";

type Shortcut = [label: string, keys: string];
type GlobalActionKey = keyof DesktopShortcuts;

const GLOBAL_ACTIONS: Array<{
  id: GlobalActionKey;
  label: string;
  description: string;
}> = [
  {
    id: "captureSelection",
    label: "Capture selected text",
    description: "Highlight selected text from any Windows app",
  },
  {
    id: "screenOcr",
    label: "Screen Snip + Windows OCR",
    description: "Drag over images, PDFs, or slides to extract text offline",
  },
  {
    id: "spotlight",
    label: "Global Spotlight & Quick Capture",
    description: "Search your library or add a quick task from anywhere",
  },
  {
    id: "microReview",
    label: "Micro-Review Flashcards",
    description: "Pop up an always-on-top Anki micro-review card anywhere",
  },
];

const GROUPS: Array<{ title: string; items: Shortcut[] }> = [
  {
    title: "Dashboard",
    items: [
      ["Open search", "Cmd/Ctrl K"],
      ["Next highlight", "J"],
      ["Previous highlight", "K"],
      ["Copy quote", "C"],
      ["Set highlight color", "1-5"],
    ],
  },
  {
    title: "Note editor",
    items: [
      ["Bold / Italic / Underline", "Ctrl B / I / U"],
      ["Paste image", "Ctrl/Cmd V"],
      ["Slash commands", "/"],
    ],
  },
  {
    title: "Whiteboard",
    items: [
      ["Toggle fullscreen", "F"],
      ["Exit fullscreen", "Esc"],
    ],
  },
];

export function ShortcutsTab() {
  const runningInDesktop = isDesktopApp();
  const [desktopShortcuts, setDesktopShortcuts] = useState<DesktopShortcuts>(
    DEFAULT_DESKTOP_SHORTCUTS,
  );
  const [recordingKey, setRecordingKey] = useState<GlobalActionKey | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!runningInDesktop) return;
    let active = true;
    let unsub: (() => void) | null = null;

    void getDesktopShortcuts().then((loaded) => {
      if (active && loaded) setDesktopShortcuts(loaded);
    });

    void subscribeDesktopShortcutsUpdated((updated) => {
      if (active) setDesktopShortcuts(updated);
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, [runningInDesktop]);

  useEffect(() => {
    if (!recordingKey) return;

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === "Escape") {
        setRecordingKey(null);
        setError(null);
        return;
      }

      const parsed = parseShortcutFromKeyEvent(e);
      if (parsed.status === "ignore") return;
      if (parsed.status === "invalid") {
        setError(parsed.message);
        return;
      }

      const next: DesktopShortcuts = {
        ...desktopShortcuts,
        [recordingKey]: parsed.shortcut,
      };

      setError(null);
      setSaving(true);
      void updateDesktopShortcuts(next)
        .then((applied) => {
          setDesktopShortcuts(applied);
          setRecordingKey(null);
          toast.success(`Shortcut updated to ${parsed.shortcut}`);
        })
        .catch((err) => {
          const message =
            typeof err === "string"
              ? err
              : err instanceof Error
                ? err.message
                : "Could not register that shortcut.";
          setError(message);
        })
        .finally(() => {
          setSaving(false);
        });
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [desktopShortcuts, recordingKey]);

  async function handleResetDefaults() {
    if (saving) return;
    setSaving(true);
    setError(null);
    setRecordingKey(null);
    try {
      const applied = await resetDesktopShortcuts();
      if (applied) setDesktopShortcuts(applied);
      toast.success("Desktop shortcuts reset to defaults");
    } catch (err) {
      const message =
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Could not reset shortcuts.";
      setError(message);
    } finally {
      setSaving(false);
    }
  }

  const isDefault =
    desktopShortcuts.captureSelection ===
      DEFAULT_DESKTOP_SHORTCUTS.captureSelection &&
    desktopShortcuts.screenOcr === DEFAULT_DESKTOP_SHORTCUTS.screenOcr &&
    desktopShortcuts.spotlight === DEFAULT_DESKTOP_SHORTCUTS.spotlight &&
    desktopShortcuts.microReview === DEFAULT_DESKTOP_SHORTCUTS.microReview;

  return (
    <>
      <h1 className="mb-2 font-display text-3xl font-semibold">Shortcuts</h1>
      <p className="mb-8 text-sm leading-6 text-ink-3">
        {runningInDesktop
          ? "Customize your Windows global shortcuts below. Changes take effect immediately across all apps."
          : "These shortcuts are active in the dashboard. Number keys also work in the extension selection toolbar."}
      </p>

      {runningInDesktop && (
        <div className="mb-8" data-testid="desktop-global-shortcuts-section">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-4">
              Windows Global Shortcuts
            </h2>
            {!isDefault && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleResetDefaults()}
                data-testid="reset-desktop-shortcuts"
                className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 py-0.5 font-mono text-[10px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink disabled:opacity-50"
              >
                <RotateCcw size={10} />
                Reset defaults
              </button>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mb-2 rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {GLOBAL_ACTIONS.map((action) => {
            const isRecording = recordingKey === action.id;
            const tokens = splitShortcutTokens(desktopShortcuts[action.id]);
            return (
              <div
                key={action.id}
                className="flex min-h-[54px] items-center justify-between gap-3 border-b border-rule py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-ink">{action.label}</div>
                  <div className="text-xs text-ink-4">{action.description}</div>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  data-testid={`desktop-shortcut-${action.id}`}
                  onClick={() => {
                    setError(null);
                    setRecordingKey(isRecording ? null : action.id);
                  }}
                  title="Click to record a new global shortcut"
                  className={cn(
                    "inline-flex min-w-[148px] shrink-0 items-center justify-center gap-1 rounded-md border px-2.5 py-1.5 text-xs transition-colors",
                    isRecording
                      ? "border-accent bg-accent-tint font-medium text-ink"
                      : "border-rule bg-paper-2 text-ink-2 hover:border-rule-2 hover:bg-paper hover:text-ink",
                  )}
                >
                  {isRecording ? (
                    <span className="font-mono text-[11px] text-accent-2">
                      Press keys… (Esc)
                    </span>
                  ) : (
                    tokens.map((tok, i) => (
                      <span
                        key={`${tok}-${i}`}
                        className="inline-flex items-center gap-1"
                      >
                        {i > 0 && (
                          <span className="text-[10px] text-ink-4">+</span>
                        )}
                        <kbd className="rounded border border-rule-2 bg-paper px-1.5 py-0.5 font-mono text-[10.5px] text-ink-2">
                          {tok}
                        </kbd>
                      </span>
                    ))
                  )}
                </button>
              </div>
            );
          })}
          <p className="mt-2 text-[11px] text-ink-4">
            Click any shortcut above and press your preferred key combination
            (must include Ctrl, Alt, or Win).
          </p>
        </div>
      )}

      {GROUPS.map((group) => (
        <div key={group.title} className="mb-8 last:mb-0">
          <h2 className="mb-2 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-4">
            {group.title}
          </h2>
          {group.items.map(([label, key]) => (
            <div
              key={label}
              className="flex h-11 items-center border-b border-rule text-sm"
            >
              <span className="flex-1">{label}</span>
              <kbd className="rounded border border-rule-2 px-2 py-1 font-mono text-xs text-ink-3">
                {key}
              </kbd>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}
