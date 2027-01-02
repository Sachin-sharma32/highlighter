import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowUpRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Link2,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { friendlyErrorMessage } from "@/lib/errors";
import { KeepInMindPanel } from "@/components/KeepInMindPanel";
import { BunnyEarsIcon } from "@/components/MarginBunny";
import { triggerInkFlourish } from "@/lib/easterEggs";

type Recurrence = "daily" | "weekly" | "monthly";

type TodoItem = {
  _id: Id<"todos">;
  text: string;
  done: boolean;
  link?: string;
  linkTitle?: string;
  dueAt?: number;
  recurrence?: Recurrence;
  completedAt?: number;
  order: number;
  createdAt: number;
};

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function endOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDueLabel(dueAt: number, now: number): string {
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  const tomorrowEnd = todayEnd + 24 * 60 * 60 * 1000;
  const d = new Date(dueAt);
  const timeStr = d.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  if (dueAt < todayStart) {
    return `${d.toLocaleDateString([], { month: "short", day: "numeric" })} · ${timeStr}`;
  }
  if (dueAt <= todayEnd) return `Today · ${timeStr}`;
  if (dueAt <= tomorrowEnd) return `Tomorrow · ${timeStr}`;
  return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} · ${timeStr}`;
}

function hostnameLabel(url: string, title?: string): string {
  if (title?.trim()) return title.trim();
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function isSafeLink(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function TasksView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab =
    searchParams.get("tab") === "keep-in-mind" ? "keep-in-mind" : "tasks";
  const rawTodos = useQuery(api.todos.list);
  const bunnyConfig = useQuery(api.bunny.getConfig);
  const activeBunnyCount = (bunnyConfig?.reminders ?? []).filter(
    (r) => r.enabled,
  ).length;
  const createTodo = useMutation(api.todos.create);
  const updateTodo = useMutation(api.todos.update);
  const removeTodo = useMutation(api.todos.remove);
  const clearCompleted = useMutation(api.todos.clearCompleted);
  const restoreArchive = useMutation(api.archive.restore);

  const [text, setText] = useState("");
  const [dueInput, setDueInput] = useState("");
  const [recurrence, setRecurrence] = useState<Recurrence | "">("");
  const [linkInput, setLinkInput] = useState("");
  const [linkTitleInput, setLinkTitleInput] = useState("");
  const [showExtras, setShowExtras] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);

  const [editingId, setEditingId] = useState<Id<"todos"> | null>(null);
  const [editText, setEditText] = useState("");
  const [editDue, setEditDue] = useState("");
  const [editRecurrence, setEditRecurrence] = useState<Recurrence | "">("");
  const [editLink, setEditLink] = useState("");
  const [editLinkTitle, setEditLinkTitle] = useState("");

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const isLoading = rawTodos === undefined;

  const { overdue, today, upcoming, anytime, completed } = useMemo(() => {
    const todos = (rawTodos ?? []) as TodoItem[];
    const todayEnd = endOfDay(now);
    const overdueList: TodoItem[] = [];
    const todayList: TodoItem[] = [];
    const upcomingList: TodoItem[] = [];
    const anytimeList: TodoItem[] = [];
    const completedList: TodoItem[] = [];

    for (const t of todos) {
      if (t.done) {
        completedList.push(t);
      } else if (t.dueAt == null) {
        anytimeList.push(t);
      } else if (t.dueAt < now) {
        overdueList.push(t);
      } else if (t.dueAt <= todayEnd) {
        todayList.push(t);
      } else {
        upcomingList.push(t);
      }
    }

    overdueList.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
    todayList.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
    upcomingList.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
    completedList.sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));

    return {
      overdue: overdueList,
      today: todayList,
      upcoming: upcomingList,
      anytime: anytimeList,
      completed: completedList,
    };
  }, [rawTodos, now]);

  const activeCount =
    overdue.length + today.length + upcoming.length + anytime.length;

  function setPresetDue(kind: "today" | "tomorrow" | "week") {
    const d = new Date();
    if (kind === "today") {
      d.setHours(18, 0, 0, 0);
      if (d.getTime() < Date.now()) d.setHours(23, 59, 0, 0);
    } else if (kind === "tomorrow") {
      d.setDate(d.getDate() + 1);
      d.setHours(10, 0, 0, 0);
    } else {
      d.setDate(d.getDate() + 7);
      d.setHours(10, 0, 0, 0);
    }
    setDueInput(toDatetimeLocalValue(d.getTime()));
    setShowExtras(true);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || submitting) return;
    setSubmitting(true);
    try {
      const trimmedLink = linkInput.trim();
      const normalizedLink = trimmedLink
        ? /^https?:\/\//i.test(trimmedLink)
          ? trimmedLink
          : `https://${trimmedLink}`
        : undefined;
      if (normalizedLink && !isSafeLink(normalizedLink)) {
        toast.error("Task link must be a valid https:// or http:// URL.");
        setSubmitting(false);
        return;
      }
      const dueMs = dueInput ? new Date(dueInput).getTime() : undefined;
      await createTodo({
        text: clean,
        dueAt: dueMs && Number.isFinite(dueMs) ? dueMs : undefined,
        recurrence: recurrence || undefined,
        link: normalizedLink,
        linkTitle: linkTitleInput.trim() || undefined,
      });
      setText("");
      setDueInput("");
      setRecurrence("");
      setLinkInput("");
      setLinkTitleInput("");
      setShowExtras(false);
      toast.success("Task added");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t add task."));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggle(todo: TodoItem) {
    const completingLastOpen = !todo.done && activeCount === 1;
    try {
      await updateTodo({ id: todo._id, done: !todo.done });
      if (completingLastOpen) {
        triggerInkFlourish("tasks");
      }
      if (!todo.done && todo.recurrence) {
        toast.success(`Done — scheduled next ${todo.recurrence} occurrence.`);
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update task."));
    }
  }

  async function handleDelete(todo: TodoItem) {
    try {
      await removeTodo({ id: todo._id });
      toast("Task moved to Archive", {
        action: {
          label: "Undo",
          onClick: () => {
            void restoreArchive({
              entityType: "todos",
              id: todo._id,
            }).catch(() => toast.error("Couldn’t restore task."));
          },
        },
      });
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t delete task."));
    }
  }

  function startEdit(todo: TodoItem) {
    setEditingId(todo._id);
    setEditText(todo.text);
    setEditDue(todo.dueAt != null ? toDatetimeLocalValue(todo.dueAt) : "");
    setEditRecurrence(todo.recurrence ?? "");
    setEditLink(todo.link ?? "");
    setEditLinkTitle(todo.linkTitle ?? "");
  }

  async function commitEdit(todo: TodoItem) {
    const clean = editText.trim();
    if (!clean) {
      toast.error("Task text cannot be empty.");
      return;
    }
    const trimmedLink = editLink.trim();
    const normalizedLink = trimmedLink
      ? /^https?:\/\//i.test(trimmedLink)
        ? trimmedLink
        : `https://${trimmedLink}`
      : null;
    if (normalizedLink && !isSafeLink(normalizedLink)) {
      toast.error("Link must start with https:// or http://.");
      return;
    }
    const parsedDue = editDue ? new Date(editDue).getTime() : null;
    try {
      await updateTodo({
        id: todo._id,
        text: clean,
        dueAt:
          parsedDue !== null && Number.isFinite(parsedDue) ? parsedDue : null,
        recurrence: editRecurrence || null,
        link: normalizedLink,
        linkTitle: editLinkTitle.trim() || null,
      });
      setEditingId(null);
      toast.success("Task updated");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update task."));
    }
  }

  async function handleClearCompleted() {
    try {
      await clearCompleted();
      toast.success("Completed tasks moved to Archive");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t clear completed tasks."));
    }
  }

  function renderTaskRow(todo: TodoItem, isOverdue = false) {
    const isEditing = editingId === todo._id;
    if (isEditing) {
      return (
        <li
          key={todo._id}
          className="rounded-xl border border-rule-2 bg-paper-2/70 p-3"
        >
          <div className="flex flex-col gap-2.5">
            <Input
              autoFocus
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void commitEdit(todo);
                }
                if (e.key === "Escape") setEditingId(null);
              }}
              className="bg-paper text-sm"
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="datetime-local"
                value={editDue}
                onChange={(e) => setEditDue(e.target.value)}
                className="h-9 rounded-md border border-rule bg-paper px-2.5 text-xs text-ink outline-none focus:border-rule-2"
                aria-label="Due date"
              />
              <select
                value={editRecurrence}
                onChange={(e) =>
                  setEditRecurrence(e.target.value as Recurrence | "")
                }
                className="h-9 rounded-md border border-rule bg-paper px-2.5 text-xs text-ink outline-none focus:border-rule-2"
                aria-label="Recurrence"
              >
                <option value="">No repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                value={editLink}
                onChange={(e) => setEditLink(e.target.value)}
                placeholder="https://… (optional link)"
                className="h-9 bg-paper text-xs"
              />
              <Input
                value={editLinkTitle}
                onChange={(e) => setEditLinkTitle(e.target.value)}
                placeholder="Link label (optional)"
                className="h-9 bg-paper text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditingId(null)}
                className="h-8 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void commitEdit(todo)}
                className="h-8 bg-ink text-xs text-paper hover:bg-ink-2"
              >
                Save
              </Button>
            </div>
          </div>
        </li>
      );
    }

    return (
      <li
        key={todo._id}
        data-testid={`task-row-${todo._id}`}
        className="group flex items-start gap-3 rounded-xl border border-rule bg-paper px-3.5 py-3 transition-colors hover:border-rule-2"
      >
        <button
          type="button"
          onClick={() => void handleToggle(todo)}
          aria-label={
            todo.done
              ? `Mark "${todo.text}" incomplete`
              : `Complete "${todo.text}"`
          }
          className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border transition-colors ${
            todo.done
              ? "border-emerald-600 bg-emerald-600 text-white"
              : "border-rule-2 hover:border-ink"
          }`}
        >
          {todo.done && <Check size={12} strokeWidth={2.5} />}
        </button>

        <div className="min-w-0 flex-1">
          <p
            className={`break-words text-[14px] leading-snug ${
              todo.done ? "text-ink-4 line-through" : "text-ink"
            }`}
          >
            {todo.text}
          </p>
          {(todo.dueAt != null || todo.recurrence || todo.link) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              {todo.dueAt != null && (
                <span
                  className={`inline-flex items-center gap-1 font-mono ${
                    isOverdue && !todo.done
                      ? "font-medium text-red-600 dark:text-red-400"
                      : "text-ink-4"
                  }`}
                >
                  <Clock size={11} />
                  {formatDueLabel(todo.dueAt, now)}
                </span>
              )}
              {todo.recurrence && (
                <span className="inline-flex items-center gap-1 font-mono capitalize text-ink-4">
                  <Repeat size={10} />
                  {todo.recurrence}
                </span>
              )}
              {todo.link && isSafeLink(todo.link) && (
                <a
                  href={todo.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex max-w-[240px] items-center gap-1 truncate text-accent-2 hover:underline"
                >
                  <Link2 size={11} className="shrink-0" />
                  <span className="truncate">
                    {hostnameLabel(todo.link, todo.linkTitle)}
                  </span>
                  <ArrowUpRight size={10} className="shrink-0" />
                </a>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
          {!todo.done && (
            <button
              type="button"
              onClick={() => startEdit(todo)}
              aria-label={`Edit "${todo.text}"`}
              title="Edit task"
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-4 hover:bg-paper-2 hover:text-ink"
            >
              <Pencil size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDelete(todo)}
            aria-label={`Delete "${todo.text}"`}
            title="Delete task"
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-4 hover:bg-paper-2 hover:text-red-600 dark:hover:text-red-400"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </li>
    );
  }

  function renderSection(
    title: string,
    items: TodoItem[],
    opts?: { accent?: string; isOverdue?: boolean },
  ) {
    if (items.length === 0) return null;
    return (
      <section className="space-y-2">
        <h2
          className={`flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.08em] ${opts?.accent ?? "text-ink-4"}`}
        >
          {title}
          <span className="rounded-full bg-paper-2 px-1.5 py-0.5 text-[10px] tabular-nums text-ink-3">
            {items.length}
          </span>
        </h2>
        <ul className="space-y-2">
          {items.map((item) => renderTaskRow(item, opts?.isOverdue))}
        </ul>
      </section>
    );
  }

  return (
    <div
      className="flex min-w-0 flex-1 flex-col overflow-hidden bg-paper"
      data-testid="tasks-view"
    >
      <div className="shrink-0 border-b border-rule px-5 py-4 sm:px-8">
        <div className="mx-auto max-w-2xl">
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-medium tracking-tight text-ink">
                {activeTab === "keep-in-mind" ? "Keep in Mind" : "Tasks"}
              </h1>
              <p className="mt-0.5 text-xs text-ink-4">
                {activeTab === "keep-in-mind"
                  ? "Evergreen habits and gentle reminders delivered by the Margin Bunny."
                  : "Synced live with your extension widget, push reminders, and MCP clients."}
              </p>
            </div>
            {activeTab === "tasks" && !isLoading && (
              <span className="font-mono text-[11px] tabular-nums text-ink-4">
                {activeCount} open
                {overdue.length > 0 ? ` · ${overdue.length} overdue` : ""}
              </span>
            )}
          </div>

          <div
            className="mt-3 inline-flex items-center gap-1 rounded-xl border border-rule bg-paper-2 p-1"
            role="tablist"
            aria-label="Tasks and Keep in Mind"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "tasks"}
              data-testid="tasks-tab-todos"
              onClick={() => setSearchParams({}, { replace: true })}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                activeTab === "tasks"
                  ? "bg-paper text-ink shadow-paper-1"
                  : "text-ink-3 hover:text-ink"
              }`}
            >
              Tasks
              {!isLoading && activeCount > 0 && (
                <span className="ml-1.5 font-mono text-[10px] tabular-nums text-ink-4">
                  {activeCount}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "keep-in-mind"}
              data-testid="tasks-tab-keep-in-mind"
              onClick={() =>
                setSearchParams({ tab: "keep-in-mind" }, { replace: true })
              }
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                activeTab === "keep-in-mind"
                  ? "bg-paper text-ink shadow-paper-1"
                  : "text-ink-3 hover:text-ink"
              }`}
            >
              <BunnyEarsIcon size={13} className="text-accent-2" />
              Keep in Mind
              {activeBunnyCount > 0 && (
                <span className="font-mono text-[10px] tabular-nums text-ink-4">
                  {activeBunnyCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8">
        <div className="mx-auto max-w-2xl space-y-6">
          {activeTab === "keep-in-mind" ? (
            <KeepInMindPanel />
          ) : (
            <>
              {/* Quick add */}
              <form
                onSubmit={(e) => void handleCreate(e)}
                className="rounded-2xl border border-rule bg-paper-2/60 p-3.5 shadow-paper-1"
              >
                <div className="flex items-center gap-2">
                  <Input
                    data-testid="task-add-input"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Add a task to remember or act on…"
                    className="flex-1 border-0 bg-transparent px-1 text-[14px] shadow-none focus-visible:ring-0"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!text.trim() || submitting}
                    className="h-8 gap-1 rounded-lg bg-ink px-3 text-xs text-paper hover:bg-ink-2"
                  >
                    <Plus size={13} /> Add
                  </Button>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-rule/60 pt-2.5">
                  <button
                    type="button"
                    onClick={() => setPresetDue("today")}
                    className="rounded-full border border-rule bg-paper px-2.5 py-1 text-[11px] text-ink-3 hover:border-rule-2 hover:text-ink"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setPresetDue("tomorrow")}
                    className="rounded-full border border-rule bg-paper px-2.5 py-1 text-[11px] text-ink-3 hover:border-rule-2 hover:text-ink"
                  >
                    Tomorrow
                  </button>
                  <button
                    type="button"
                    onClick={() => setPresetDue("week")}
                    className="rounded-full border border-rule bg-paper px-2.5 py-1 text-[11px] text-ink-3 hover:border-rule-2 hover:text-ink"
                  >
                    Next week
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowExtras((v) => !v)}
                    className="ml-auto inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-ink-4 hover:bg-paper hover:text-ink-2"
                  >
                    <Calendar size={11} />
                    {showExtras ? "Hide details" : "Date, repeat & link"}
                  </button>
                </div>

                {showExtras && (
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="relative flex items-center">
                      <input
                        type="datetime-local"
                        value={dueInput}
                        onChange={(e) => setDueInput(e.target.value)}
                        className="h-9 w-full rounded-md border border-rule bg-paper px-2.5 text-xs text-ink outline-none focus:border-rule-2"
                        aria-label="Due date and time"
                      />
                      {dueInput && (
                        <button
                          type="button"
                          onClick={() => setDueInput("")}
                          aria-label="Clear due date"
                          className="absolute right-8 text-ink-4 hover:text-ink"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                    <select
                      value={recurrence}
                      onChange={(e) =>
                        setRecurrence(e.target.value as Recurrence | "")
                      }
                      className="h-9 rounded-md border border-rule bg-paper px-2.5 text-xs text-ink outline-none focus:border-rule-2"
                      aria-label="Recurrence"
                    >
                      <option value="">No repeat</option>
                      <option value="daily">Repeat daily</option>
                      <option value="weekly">Repeat weekly</option>
                      <option value="monthly">Repeat monthly</option>
                    </select>
                    <Input
                      value={linkInput}
                      onChange={(e) => setLinkInput(e.target.value)}
                      placeholder="https://… (optional source link)"
                      className="h-9 bg-paper text-xs"
                    />
                    <Input
                      value={linkTitleInput}
                      onChange={(e) => setLinkTitleInput(e.target.value)}
                      placeholder="Link label (optional)"
                      className="h-9 bg-paper text-xs"
                    />
                  </div>
                )}
              </form>

              {isLoading ? (
                <div className="space-y-2.5">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-14 animate-pulse rounded-xl border border-rule bg-paper-2"
                    />
                  ))}
                </div>
              ) : activeCount === 0 && completed.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-rule py-14 text-center">
                  <p className="font-display text-lg text-ink">All clear</p>
                  <p className="mt-1 text-xs text-ink-4">
                    Add a task above, or turn any highlight or note into a
                    follow-up.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {renderSection("Overdue", overdue, {
                    accent: "text-red-600 dark:text-red-400",
                    isOverdue: true,
                  })}
                  {renderSection("Today", today)}
                  {renderSection("Upcoming", upcoming)}
                  {renderSection("Anytime", anytime)}

                  {completed.length > 0 && (
                    <section className="space-y-2 border-t border-rule pt-4">
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setShowCompleted((v) => !v)}
                          aria-expanded={showCompleted}
                          className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-ink-4 hover:text-ink-2"
                        >
                          {showCompleted ? (
                            <ChevronDown size={12} />
                          ) : (
                            <ChevronRight size={12} />
                          )}
                          Completed ({completed.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleClearCompleted()}
                          className="text-[11px] text-ink-4 hover:text-red-600 dark:hover:text-red-400"
                        >
                          Clear completed
                        </button>
                      </div>
                      {showCompleted && (
                        <ul className="space-y-2">
                          {completed.map((item) => renderTaskRow(item))}
                        </ul>
                      )}
                    </section>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
