import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  hideOverlayWindow,
  openMainRoute,
  setDesktopFocusHudCompact,
} from "@/lib/desktop";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTzOffsetMinutes(): number {
  return -new Date().getTimezoneOffset();
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function DesktopFocusHud() {
  const [compact, setCompact] = useState(false);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const todayKey = getLocalDateKey(new Date(now));
  const state = useQuery(api.pomodoro.getState, { todayKey });
  const rawTodos = useQuery(api.todos.list);

  const startTimer = useMutation(api.pomodoro.start);
  const pauseTimer = useMutation(api.pomodoro.pause);
  const resumeTimer = useMutation(api.pomodoro.resume);
  const resetTimer = useMutation(api.pomodoro.reset);
  const skipPhase = useMutation(api.pomodoro.skipPhase);
  const createTodo = useMutation(api.todos.create);
  const updateTodo = useMutation(api.todos.update);

  const phase = state?.phase ?? "work";
  const status = state?.status ?? "idle";
  const workMinutes = state?.workMinutes ?? 25;
  const restMinutes = state?.restMinutes ?? 5;
  const completedToday = state?.completedToday ?? 0;

  useEffect(() => {
    if (status !== "running") return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [status, state?.endsAt]);

  const totalMs = (phase === "work" ? workMinutes : restMinutes) * 60_000;
  const remainingMs =
    status === "running" && state?.endsAt
      ? Math.max(0, state.endsAt - now)
      : (state?.remainingMs ?? totalMs);

  const openTodos = useMemo(
    () => (rawTodos ?? []).filter((t) => !t.done),
    [rawTodos],
  );

  async function handleToggleCompact() {
    const next = !compact;
    setCompact(next);
    try {
      await setDesktopFocusHudCompact(next);
    } catch {
      /* ignore resize failure */
    }
  }

  async function handlePrimaryAction() {
    try {
      const tz = getTzOffsetMinutes();
      if (status === "running") {
        await pauseTimer({});
      } else if (status === "paused") {
        await resumeTimer({ tzOffsetMinutes: tz });
      } else {
        await startTimer({ phase, tzOffsetMinutes: tz });
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not update timer."));
    }
  }

  async function handleAddTodo(e: React.FormEvent) {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean || submitting) return;
    setSubmitting(true);
    try {
      await createTodo({ text: clean });
      setDraft("");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not add task."));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCompleteTodo(id: Id<"todos">) {
    try {
      await updateTodo({ id, done: true });
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not update task."));
    }
  }

  return (
    <div
      data-testid="desktop-focus-hud"
      className="flex h-screen w-screen flex-col overflow-hidden border border-rule-2 bg-paper text-ink"
    >
      {/* Draggable Pomodoro header strip */}
      <div
        data-tauri-drag-region
        className="flex h-[56px] shrink-0 select-none items-center justify-between gap-2 border-b border-rule bg-paper-2 px-3"
      >
        <div data-tauri-drag-region className="flex items-center gap-2">
          <span
            className={cn(
              "h-2 w-2 shrink-0 rounded-full",
              status === "running" && phase === "work"
                ? "animate-pulse bg-accent"
                : status === "running" && phase === "rest"
                  ? "animate-pulse bg-emerald-600"
                  : status === "paused"
                    ? "bg-amber-500"
                    : "bg-ink-4",
            )}
          />
          <div data-tauri-drag-region className="leading-none">
            <div
              data-tauri-drag-region
              className="font-mono text-[15px] font-semibold tabular-nums text-ink"
            >
              {formatClock(remainingMs)}
            </div>
            <div
              data-tauri-drag-region
              className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-ink-4"
            >
              {status === "paused"
                ? "Paused"
                : phase === "rest"
                  ? "Rest"
                  : status === "running"
                    ? "Focus"
                    : "Ready"}{" "}
              · {completedToday} today
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handlePrimaryAction()}
            title={
              status === "running" ? "Pause timer" : "Start / resume timer"
            }
            aria-label={status === "running" ? "Pause timer" : "Start timer"}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md transition-colors",
              status === "running"
                ? "border border-rule-2 bg-paper text-ink hover:bg-paper-3"
                : phase === "rest"
                  ? "bg-emerald-700 text-white hover:bg-emerald-800"
                  : "bg-ink text-paper hover:bg-ink-2",
            )}
          >
            {status === "running" ? (
              <Pause size={12} className="fill-current" />
            ) : (
              <Play size={12} className="fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void resetTimer({ phase })}
            title="Reset session"
            aria-label="Reset session"
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <RotateCcw size={12} />
          </button>

          <button
            type="button"
            onClick={() =>
              void skipPhase({ tzOffsetMinutes: getTzOffsetMinutes() })
            }
            title={phase === "work" ? "Switch to rest" : "Switch to focus"}
            aria-label="Switch phase"
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <SkipForward size={12} />
          </button>

          <span className="mx-0.5 h-4 w-px bg-rule" aria-hidden="true" />

          <button
            type="button"
            onClick={() => void handleToggleCompact()}
            title={compact ? "Expand tasks" : "Collapse to timer bar"}
            aria-label={compact ? "Expand tasks" : "Collapse to timer bar"}
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            {compact ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </button>

          <button
            type="button"
            onClick={() => void hideOverlayWindow()}
            title="Hide Focus HUD"
            aria-label="Hide Focus HUD"
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Expandable Floating To-Do workspace */}
      {!compact && (
        <>
          <form
            onSubmit={(e) => void handleAddTodo(e)}
            className="flex shrink-0 items-center gap-1.5 border-b border-rule bg-paper px-3 py-2"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Add a quick task…"
              className="h-7 flex-1 rounded-md border border-rule bg-paper-2/70 px-2.5 text-xs text-ink placeholder:text-ink-4 outline-none focus:border-accent/60 focus:bg-paper"
            />
            <button
              type="submit"
              disabled={!draft.trim() || submitting}
              aria-label="Add task"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink text-paper transition-colors hover:bg-ink-2 disabled:opacity-40"
            >
              <Plus size={13} />
            </button>
          </form>

          <div className="flex-1 overflow-y-auto p-2">
            {openTodos.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-xs text-ink-4">
                <span>All clear</span>
                <span className="text-[11px]">
                  Add a task above to keep it pinned on top.
                </span>
              </div>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {openTodos.map((todo) => {
                  const overdue =
                    typeof todo.dueAt === "number" && todo.dueAt < now;
                  return (
                    <li
                      key={todo._id}
                      className="group flex items-start gap-2 rounded-md border border-transparent px-2 py-1.5 transition-colors hover:border-rule hover:bg-paper-2/60"
                    >
                      <button
                        type="button"
                        onClick={() => void handleCompleteTodo(todo._id)}
                        aria-label={`Complete "${todo.text}"`}
                        className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-rule-2 bg-paper text-transparent transition-colors hover:border-accent hover:text-accent"
                      >
                        <Check size={10} />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="break-words text-xs leading-snug text-ink">
                          {todo.text}
                        </div>
                        {typeof todo.dueAt === "number" && (
                          <div
                            className={cn(
                              "mt-0.5 font-mono text-[9.5px]",
                              overdue ? "text-red-500" : "text-ink-4",
                            )}
                          >
                            {overdue ? "Overdue · " : "Due "}
                            {new Date(todo.dueAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-rule bg-paper-2 px-3 py-1.5 font-mono text-[10px] text-ink-4">
            <span>{openTodos.length} open</span>
            <button
              type="button"
              onClick={() => void openMainRoute("/tasks")}
              className="inline-flex items-center gap-1 text-ink-3 transition-colors hover:text-ink"
            >
              Full Tasks <ExternalLink size={10} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
