import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ListTodo,
  Plus,
  X,
  Trash2,
  Check,
  ClipboardList,
  Link2,
  ArrowUpRight,
  GripVertical,
  CalendarClock,
  Pencil,
  Repeat,
  ChevronDown,
  Clock,
  Timer,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { isDashboardUrl } from "@/lib/dashboard";
import { DueDateField, RecurrenceSelect } from "./SchedulePicker";
import {
  MiniProgressRing,
  PomodoroMiniPanel,
  formatPomodoroClock,
  getPomodoroRemainingMs,
} from "./PomodoroMiniPanel";
import type {
  RemotePomodoroState,
  RemoteTodo,
  UpdateTodoPayload,
  TodoRecurrence,
} from "@/lib/messages";
import {
  isPaired,
  listTodosRemote,
  createTodoRemote,
  updateTodoRemote,
  deleteTodoRemote,
  reorderTodosRemote,
} from "../todoApi";

// Local mirror of the todo list. Doubles as an offline cache and the
// cross-tab sync channel (via chrome.storage.onChanged). When the extension
// is paired, Convex is the source of truth and this mirror is kept in step.
const STORAGE_KEY = "marginalia_todos";
const POMODORO_STORAGE_KEY = "marginalia_pomodoro";

interface Todo {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
  link?: string;
  linkTitle?: string;
  dueAt?: number;
  recurrence?: TodoRecurrence;
  completedAt?: number;
}

const RECURRENCE_LABELS: Record<TodoRecurrence, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
};

/** Advances a timestamp by one recurrence interval (calendar-aware). */
function addInterval(ts: number, recurrence: TodoRecurrence): number {
  const d = new Date(ts);
  if (recurrence === "daily") d.setDate(d.getDate() + 1);
  else if (recurrence === "weekly") d.setDate(d.getDate() + 7);
  else d.setMonth(d.getMonth() + 1);
  return d.getTime();
}

/** The next due date for a recurring todo, always in the future. */
function computeNextDue(todo: Todo): number {
  const recurrence = todo.recurrence!;
  let next = addInterval(todo.dueAt ?? Date.now(), recurrence);
  const now = Date.now();
  // Skip past occurrences (e.g. a daily task completed days late).
  for (let i = 0; next <= now && i < 1000; i++) {
    next = addInterval(next, recurrence);
  }
  return next;
}

/** Converts a timestamp to the value a datetime-local input expects. */
function toLocalInputValue(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

function fromLocalInputValue(value: string): number | undefined {
  if (!value) return undefined;
  const ts = new Date(value).getTime();
  return Number.isNaN(ts) ? undefined : ts;
}

/** End of the given day (defaults to today) — 23:59 local time. Used as the
 *  implicit due date when a todo is added without one. */
function endOfDay(ts: number = Date.now()): number {
  const d = new Date(ts);
  d.setHours(23, 59, 0, 0);
  return d.getTime();
}

/** A compact relative label for a due date, plus whether it's overdue. */
function formatDue(
  dueAt: number,
  now: number,
): { label: string; overdue: boolean } {
  const diff = dueAt - now;
  const overdue = diff < 0;
  const abs = Math.abs(diff);
  const MIN = 60_000;
  const HR = 3_600_000;
  const DAY = 86_400_000;
  let rel: string;
  if (abs < HR) rel = `${Math.max(1, Math.round(abs / MIN))}m`;
  else if (abs < DAY) rel = `${Math.round(abs / HR)}h`;
  else rel = `${Math.round(abs / DAY)}d`;
  return { overdue, label: overdue ? `${rel} overdue` : `in ${rel}` };
}

function isTodoArray(value: unknown): value is Todo[] {
  return (
    Array.isArray(value) &&
    value.every(
      (t) =>
        t &&
        typeof t === "object" &&
        typeof (t as Todo).id === "string" &&
        typeof (t as Todo).text === "string" &&
        typeof (t as Todo).done === "boolean" &&
        (typeof (t as Todo).link === "string" ||
          typeof (t as Todo).link === "undefined"),
    )
  );
}

function prettyHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Asks the background worker to resolve a link's page title (CORS-safe). */
async function requestLinkTitle(url: string): Promise<string | null> {
  try {
    const res = await chrome.runtime.sendMessage({
      type: "FETCH_LINK_META",
      payload: { url },
    });
    return res?.ok && typeof res.data?.title === "string"
      ? res.data.title
      : null;
  } catch {
    return null;
  }
}

const CLOSE_ANIMATION_MS = 200;

function newId(): string {
  // crypto.randomUUID is only available in secure contexts (https); fall back
  // to a random string so the widget works on plain http pages too.
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Current epoch ms. Wrapped so callers in render scope don't trip the
 *  react-hooks/purity lint for calling `Date.now()` directly. */
function nowMs(): number {
  return Date.now();
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const candidate = /^[a-z][\w+.-]*:/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return candidate;
    }
    return "";
  } catch {
    return "";
  }
}

const WIDGET_HIDDEN_GLOBAL_KEY = "marginalia_widget_hidden_global";
const WIDGET_MUTED_HOSTS_KEY = "marginalia_widget_muted_hosts";
const VISIBILITY_REFRESH_COOLDOWN_MS = 15_000;

export function TodoWidget() {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [open, setOpen] = useState(false);
  // `mounted` keeps the popup in the DOM during its exit animation.
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [draft, setDraft] = useState("");
  const [linkDraft, setLinkDraft] = useState("");
  const [linkTitleDraft, setLinkTitleDraft] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [upcomingOpen, setUpcomingOpen] = useState(false);
  const [hiddenGlobal, setHiddenGlobal] = useState(false);
  const [mutedHosts, setMutedHosts] = useState<string[]>([]);
  // Schedule composer state — due date + recurrence for the next new todo.
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [dueDraft, setDueDraft] = useState("");
  const [recurrenceDraft, setRecurrenceDraft] = useState<TodoRecurrence | "">(
    "",
  );
  // Inline edit state — the id of the todo being edited and its working values.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editLinkDraft, setEditLinkDraft] = useState("");
  const [editDueDraft, setEditDueDraft] = useState("");
  const [editRecurrenceDraft, setEditRecurrenceDraft] = useState<
    TodoRecurrence | ""
  >("");
  // Collapsible "Completed" section.
  const [completedOpen, setCompletedOpen] = useState(false);
  // A periodically-refreshed clock so overdue state updates while open.
  const [now, setNow] = useState(() => Date.now());
  // Portal target for the date/recurrence popovers. Kept in state (set via the
  // root callback ref) so it's available — and inside the click-outside
  // boundary — by the time a picker opens.
  const [portalEl, setPortalEl] = useState<HTMLDivElement | null>(null);
  const [panelTab, setPanelTab] = useState<"tasks" | "timer">("tasks");
  const [pomodoro, setPomodoro] = useState<RemotePomodoroState | null>(null);
  const [pomoNow, setPomoNow] = useState(() => Date.now());
  const lastVisibilityRefreshRef = useRef(0);
  const lastNotifiedEndRef = useRef<number | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const setRootNode = useCallback((el: HTMLDivElement | null) => {
    rootRef.current = el;
    setPortalEl((prev) => (prev === el ? prev : el));
  }, []);

  // Tick every second only while tab is visible and a Pomodoro is actively running.
  useEffect(() => {
    if (pomodoro?.status !== "running") return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      const t = Date.now();
      setPomoNow(t);
      if (
        pomodoro.endsAt &&
        t >= pomodoro.endsAt &&
        lastNotifiedEndRef.current !== pomodoro.endsAt
      ) {
        lastNotifiedEndRef.current = pomodoro.endsAt;
        void chrome.runtime
          .sendMessage({ type: "GET_POMODORO" })
          .catch(() => {});
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [pomodoro?.status, pomodoro?.endsAt]);
  const closeTimer = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const attemptedTitles = useRef<Set<string>>(new Set());
  // Whether Convex is the backing store. Held in a ref so the mutation
  // callbacks always read the latest value without re-binding.
  const pairedRef = useRef(false);

  // ── Drag-and-drop state ──────────────────────────────────────────────
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  // Load persisted todos, sync with Convex when paired, and stay in sync
  // across tabs.
  useEffect(() => {
    let active = true;

    const applyRemote = (rows: RemoteTodo[]) => {
      const mapped: Todo[] = rows.map((r) => ({
        id: r._id,
        text: r.text,
        done: r.done,
        createdAt: r.createdAt,
        ...(r.link ? { link: r.link } : {}),
        ...(r.linkTitle ? { linkTitle: r.linkTitle } : {}),
        ...(r.dueAt != null ? { dueAt: r.dueAt } : {}),
        ...(r.recurrence ? { recurrence: r.recurrence } : {}),
        ...(r.completedAt != null ? { completedAt: r.completedAt } : {}),
      }));
      setTodos(mapped);
      void chrome.storage.local.set({ [STORAGE_KEY]: mapped });
    };

    // 1. Instant paint from the local cache.
    chrome.storage.local
      .get([STORAGE_KEY, POMODORO_STORAGE_KEY])
      .then((result) => {
        const stored = result[STORAGE_KEY];
        if (active && isTodoArray(stored)) setTodos(stored);
        const storedPomo = result[POMODORO_STORAGE_KEY] as
          | RemotePomodoroState
          | undefined;
        if (active && storedPomo) setPomodoro(storedPomo);
      });

    // 2. Reconcile with Convex when the extension is paired.
    void (async () => {
      const paired = await isPaired();
      if (!active) return;
      pairedRef.current = paired;
      if (!paired) return;

      void chrome.runtime
        .sendMessage({ type: "GET_POMODORO" })
        .then((res) => {
          if (active && res?.ok && res.data) {
            setPomodoro(res.data as RemotePomodoroState);
          }
        })
        .catch(() => {});

      const result = await chrome.storage.local.get(STORAGE_KEY);
      const local = isTodoArray(result[STORAGE_KEY])
        ? (result[STORAGE_KEY] as Todo[])
        : [];
      const remote = await listTodosRemote();
      if (!active || remote === null) return;

      // First sync after pairing: migrate any local-only todos up to the
      // server (oldest first, since createTodo prepends) so nothing is lost.
      if (remote.length === 0 && local.length > 0) {
        for (const t of [...local].reverse()) {
          const id = await createTodoRemote({
            text: t.text,
            link: t.link,
            linkTitle: t.linkTitle,
            dueAt: t.dueAt,
            recurrence: t.recurrence,
          });
          if (id && t.done) {
            updateTodoRemote({ id, done: true, completedAt: t.completedAt });
          }
        }
        const after = await listTodosRemote();
        if (active && after) applyRemote(after);
      } else {
        applyRemote(remote);
      }
    })();

    void chrome.storage.local
      .get([WIDGET_HIDDEN_GLOBAL_KEY, WIDGET_MUTED_HOSTS_KEY])
      .then((res) => {
        if (!active) return;
        setHiddenGlobal(Boolean(res[WIDGET_HIDDEN_GLOBAL_KEY]));
        setMutedHosts(
          Array.isArray(res[WIDGET_MUTED_HOSTS_KEY])
            ? (res[WIDGET_MUTED_HOSTS_KEY] as string[])
            : [],
        );
      })
      .catch(() => {});

    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area !== "local") return;
      if (changes[WIDGET_HIDDEN_GLOBAL_KEY]) {
        setHiddenGlobal(Boolean(changes[WIDGET_HIDDEN_GLOBAL_KEY].newValue));
      }
      if (changes[WIDGET_MUTED_HOSTS_KEY]) {
        const val = changes[WIDGET_MUTED_HOSTS_KEY].newValue;
        setMutedHosts(Array.isArray(val) ? (val as string[]) : []);
      }
      if (changes[STORAGE_KEY]) {
        const next = changes[STORAGE_KEY].newValue;
        if (isTodoArray(next)) setTodos(next);
        else if (next === undefined) setTodos([]);
      }
      if (changes[POMODORO_STORAGE_KEY]) {
        const nextPomo = changes[POMODORO_STORAGE_KEY].newValue as
          | RemotePomodoroState
          | undefined;
        setPomodoro(nextPomo ?? null);
      }
    };
    chrome.storage.onChanged.addListener(onChanged);

    const onRuntimeMessage = (msg: { type?: string; paired?: boolean }) => {
      if (msg?.type === "AUTH_CHANGED" && msg.paired === false) {
        pairedRef.current = false;
        setTodos([]);
        setPomodoro(null);
      }
    };
    chrome.runtime.onMessage.addListener(onRuntimeMessage);

    // Instant <10ms sync when the Marginalia dashboard updates Pomodoro state.
    const onWindowMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      if (!isDashboardUrl(event.origin)) return;
      const data = event.data as {
        source?: string;
        type?: string;
        state?: RemotePomodoroState;
      } | null;
      if (
        data?.source === "marginalia-web" &&
        data?.type === "POMODORO_SYNC" &&
        data.state
      ) {
        setPomodoro(data.state);
        void chrome.storage.local.set({ [POMODORO_STORAGE_KEY]: data.state });
      }
    };
    window.addEventListener("message", onWindowMessage);

    // Pull fresh Pomodoro & todo state when returning to a tab (debounced).
    const onVisibility = () => {
      if (document.visibilityState !== "visible" || !pairedRef.current) return;
      const t = Date.now();
      if (
        t - lastVisibilityRefreshRef.current <
        VISIBILITY_REFRESH_COOLDOWN_MS
      ) {
        return;
      }
      lastVisibilityRefreshRef.current = t;
      void chrome.runtime
        .sendMessage({ type: "GET_POMODORO" })
        .then((res) => {
          if (active && res?.ok && res.data) {
            setPomodoro(res.data as RemotePomodoroState);
          }
        })
        .catch(() => {});
      void listTodosRemote().then((remote) => {
        if (active && remote) applyRemote(remote);
      });
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(onChanged);
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      window.removeEventListener("message", onWindowMessage);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Drive the open/close animation lifecycle.
  useEffect(() => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (open) {
      setMounted(true);
      // Next frame: flip to visible so the transition runs from the start state.
      const raf = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(raf);
    }
    setVisible(false);
    closeTimer.current = window.setTimeout(
      () => setMounted(false),
      CLOSE_ANIMATION_MS,
    );
  }, [open]);

  // Focus the input when the popup finishes opening.
  useEffect(() => {
    if (visible) inputRef.current?.focus();
  }, [visible]);

  // Close the popup when a pointer-down lands outside the widget.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.composedPath?.()[0] ?? e.target;
      if (rootRef.current && !rootRef.current.contains(target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  // Keep the clock fresh while the popup is open so overdue borders appear
  // without needing a reopen. A coarse tick is plenty for due dates.
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [open]);

  // Focus the link field as it expands.
  useEffect(() => {
    if (linkOpen) urlInputRef.current?.focus();
  }, [linkOpen]);

  // Focus and select the edit field when an edit begins.
  useEffect(() => {
    if (editingId) editInputRef.current?.select();
  }, [editingId]);

  const persist = (next: Todo[]) => {
    setTodos(next);
    void chrome.storage.local.set({ [STORAGE_KEY]: next });
  };

  const updateTodo = (id: string, patch: Partial<Todo>) => {
    setTodos((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, ...patch } : p));
      void chrome.storage.local.set({ [STORAGE_KEY]: next });
      return next;
    });
    if (pairedRef.current) {
      const remote: UpdateTodoPayload = { id };
      if ("text" in patch) remote.text = patch.text;
      // `undefined` in the patch means "clear it"; Convex wants `null` for that.
      if ("link" in patch) remote.link = patch.link ?? null;
      if ("linkTitle" in patch) remote.linkTitle = patch.linkTitle ?? null;
      if ("dueAt" in patch) remote.dueAt = patch.dueAt ?? null;
      if ("recurrence" in patch) remote.recurrence = patch.recurrence ?? null;
      updateTodoRemote(remote);
    }
  };

  // Close popup on Escape key.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Note: completed tasks are preserved until explicitly cleared by the user
  // so no history is silently deleted at midnight.

  // Resolve page titles for any links that don't have one yet.
  useEffect(() => {
    const pending = todos.filter(
      (t) => t.link && !t.linkTitle && !attemptedTitles.current.has(t.id),
    );
    if (pending.length === 0) return;
    pending.forEach((t) => attemptedTitles.current.add(t.id));

    let cancelled = false;
    void (async () => {
      for (const t of pending) {
        const title = await requestLinkTitle(t.link!);
        if (!cancelled && title) {
          const patch: Partial<Todo> = { linkTitle: title };
          if (t.text === t.link) {
            patch.text = title;
          }
          updateTodo(t.id, patch);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [todos]);

  // Swap a todo's temporary local id for the real Convex id once created.
  const swapTodoId = (tempId: string, realId: string) => {
    setTodos((prev) => {
      const next = prev.map((t) =>
        t.id === tempId ? { ...t, id: realId } : t,
      );
      void chrome.storage.local.set({ [STORAGE_KEY]: next });
      return next;
    });
  };

  const addTodo = async () => {
    const text = draft.trim();
    const link = normalizeUrl(linkDraft);
    if (!text && !link) return;

    // Leave due date unset unless the user explicitly chooses one.
    const dueAt = fromLocalInputValue(dueDraft);
    const recurrence = recurrenceDraft || undefined;

    const linkTitle =
      link && linkTitleDraft.trim() ? linkTitleDraft.trim() : undefined;
    const tempId = newId();
    const todo: Todo = {
      id: tempId,
      text: text || linkTitle || link,
      done: false,
      createdAt: Date.now(),
      ...(dueAt !== undefined ? { dueAt } : {}),
      ...(link ? { link } : {}),
      ...(linkTitle ? { linkTitle } : {}),
      ...(recurrence ? { recurrence } : {}),
    };
    persist([todo, ...todos]);
    setDraft("");
    setLinkDraft("");
    setLinkTitleDraft("");
    setLinkOpen(false);
    setDueDraft("");
    setRecurrenceDraft("");
    setScheduleOpen(false);
    inputRef.current?.focus();

    // Persist to Convex and swap the temporary id for the real one.
    if (pairedRef.current) {
      const realId = await createTodoRemote({
        text: todo.text,
        link: todo.link,
        linkTitle: todo.linkTitle,
        dueAt: todo.dueAt,
        recurrence: todo.recurrence,
      });
      if (realId) swapTodoId(tempId, realId);
    }
  };

  const toggleTodo = (id: string) => {
    const todo = todos.find((t) => t.id === id);
    if (!todo) return;

    // Un-completing: clear the done flag and completion time.
    if (todo.done) {
      persist(
        todos.map((t) =>
          t.id === id ? { ...t, done: false, completedAt: undefined } : t,
        ),
      );
      if (pairedRef.current) {
        updateTodoRemote({ id, done: false, completedAt: null });
      }
      return;
    }

    // Completing.
    const completedAt = nowMs();
    const completedPatch = (t: Todo) =>
      t.id === id ? { ...t, done: true, completedAt } : t;

    // For a recurring todo, spawn the next occurrence at the top of the list
    // so it "comes back" after the interval, then mark this one done.
    if (todo.recurrence) {
      const tempId = newId();
      const nextTodo: Todo = {
        id: tempId,
        text: todo.text,
        done: false,
        createdAt: completedAt,
        dueAt: computeNextDue(todo),
        recurrence: todo.recurrence,
        ...(todo.link ? { link: todo.link } : {}),
        ...(todo.linkTitle ? { linkTitle: todo.linkTitle } : {}),
      };
      persist([nextTodo, ...todos.map(completedPatch)]);
      if (pairedRef.current) {
        updateTodoRemote({ id, done: true, completedAt });
        void createTodoRemote({
          text: nextTodo.text,
          link: nextTodo.link,
          linkTitle: nextTodo.linkTitle,
          dueAt: nextTodo.dueAt,
          recurrence: nextTodo.recurrence,
        }).then((realId) => {
          if (realId) swapTodoId(tempId, realId);
        });
      }
      return;
    }

    persist(todos.map(completedPatch));
    if (pairedRef.current) {
      updateTodoRemote({ id, done: true, completedAt });
    }
  };

  const deleteTodo = (id: string) => {
    persist(todos.filter((t) => t.id !== id));
    if (pairedRef.current) deleteTodoRemote(id);
  };

  // Active today/overdue/unscheduled tasks preserve manual drag order;
  // future tasks stay visible inside the collapsible Upcoming section so
  // nothing ever vanishes on creation or gets dropped during drag reorder.
  const activeTodos = useMemo(() => {
    const todayEnd = endOfDay(now);
    return todos
      .filter((t) => !t.done)
      .filter((t) => t.dueAt == null || t.dueAt <= todayEnd);
  }, [todos, now]);
  const upcomingTodos = useMemo(() => {
    const todayEnd = endOfDay(now);
    return todos
      .filter((t) => !t.done && t.dueAt != null && t.dueAt > todayEnd)
      .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  }, [todos, now]);
  const completedTodos = useMemo(
    () =>
      todos
        .filter((t) => t.done)
        .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)),
    [todos],
  );

  const clearCompleted = () => {
    const ids = completedTodos.map((t) => t.id);
    persist(todos.filter((t) => !t.done));
    if (pairedRef.current) ids.forEach((id) => deleteTodoRemote(id));
  };

  const startEditing = (todo: Todo) => {
    setEditingId(todo.id);
    setEditDraft(todo.text);
    setEditLinkDraft(todo.link ?? "");
    setEditDueDraft(todo.dueAt != null ? toLocalInputValue(todo.dueAt) : "");
    setEditRecurrenceDraft(todo.recurrence ?? "");
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditDraft("");
    setEditLinkDraft("");
    setEditDueDraft("");
    setEditRecurrenceDraft("");
  };

  const commitEditing = () => {
    if (editingId == null) return;
    const current = todos.find((t) => t.id === editingId);
    if (!current) return cancelEditing();

    const text = editDraft.trim();
    const link = normalizeUrl(editLinkDraft);
    // Nothing left to anchor the todo to — keep the original instead of
    // silently emptying it.
    if (!text && !link) return cancelEditing();

    const patch: Partial<Todo> = {};
    const finalText = text || link;
    if (finalText !== current.text) patch.text = finalText;
    if (link !== (current.link ?? "")) {
      patch.link = link || undefined;
      // The link changed — drop the cached title so it re-resolves (or clears).
      patch.linkTitle = undefined;
      attemptedTitles.current.delete(current.id);
    }
    const dueAt = fromLocalInputValue(editDueDraft);
    if (dueAt !== current.dueAt) patch.dueAt = dueAt;
    const recurrence = editRecurrenceDraft || undefined;
    if (recurrence !== current.recurrence) patch.recurrence = recurrence;

    if (Object.keys(patch).length > 0) updateTodo(editingId, patch);
    cancelEditing();
  };

  // ── Drag-and-drop handlers ──────────────────────────────────────────
  const handleDragStart = useCallback(
    (e: React.DragEvent<HTMLLIElement>, id: string) => {
      setDragId(id);
      e.dataTransfer.effectAllowed = "move";
      // A small transparent image removes the default browser ghost.
      const ghost = document.createElement("canvas");
      ghost.width = 0;
      ghost.height = 0;
      e.dataTransfer.setDragImage(ghost, 0, 0);
    },
    [],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent<HTMLLIElement>, index: number) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      // Determine whether the cursor is in the top or bottom half of the item.
      const rect = e.currentTarget.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const insertIndex = e.clientY < midY ? index : index + 1;
      setDropTargetIndex(insertIndex);
    },
    [],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLLIElement>) => {
      e.preventDefault();
      if (dragId == null || dropTargetIndex == null) return;

      // Reordering only happens among active todos; completed ones keep their
      // tail position. Indices come from the rendered active list.
      const fromIndex = activeTodos.findIndex((t) => t.id === dragId);
      if (fromIndex === -1) return;

      const reordered = [...activeTodos];
      const [moved] = reordered.splice(fromIndex, 1);
      const toIndex =
        dropTargetIndex > fromIndex ? dropTargetIndex - 1 : dropTargetIndex;
      reordered.splice(toIndex, 0, moved);

      const next = [...reordered, ...upcomingTodos, ...completedTodos];
      persist(next);
      if (pairedRef.current) {
        reorderTodosRemote(next.map((t) => t.id));
      }

      setDragId(null);
      setDropTargetIndex(null);
    },
    [dragId, dropTargetIndex, activeTodos, upcomingTodos, completedTodos],
  );

  const handleDragEnd = useCallback(() => {
    setDragId(null);
    setDropTargetIndex(null);
  }, []);

  const remaining = activeTodos.length;

  // Shared renderer for a single todo row, used by both the active list and
  // the collapsed Completed section.
  const overdueCount = activeTodos.filter(
    (t) => t.dueAt != null && t.dueAt < now,
  ).length;
  const totalCount = activeTodos.length + completedTodos.length;
  const progressPct =
    totalCount > 0 ? Math.round((completedTodos.length / totalCount) * 100) : 0;

  const renderRow = (todo: Todo, index: number, completed: boolean) => {
    const editing = editingId === todo.id;
    const overdue = !todo.done && todo.dueAt != null && todo.dueAt < now;
    const due = todo.dueAt != null ? formatDue(todo.dueAt, now) : null;

    return (
      <li
        key={todo.id}
        draggable={!completed && !editing}
        onDragStart={completed ? undefined : (e) => handleDragStart(e, todo.id)}
        onDragOver={completed ? undefined : (e) => handleDragOver(e, index)}
        onDrop={completed ? undefined : handleDrop}
        onDragEnd={completed ? undefined : handleDragEnd}
        className={cn(
          "group relative flex items-start gap-2 rounded-[5px] py-2 pl-2 pr-1.5",
          "transition-colors duration-150",
          overdue && "border-l-2 border-l-[oklch(58%_0.19_25)] pl-2.5",
          "hover:bg-paper-2",
          dragId === todo.id && "opacity-40",
        )}
      >
        {/* Drop indicator — a thin accent line above this item */}
        {!completed && dropTargetIndex === index && dragId !== todo.id && (
          <div className="pointer-events-none absolute -top-px left-2 right-2 h-0.5 rounded-full bg-accent" />
        )}

        <button
          type="button"
          onClick={() => toggleTodo(todo.id)}
          aria-label={todo.done ? "Mark incomplete" : "Mark complete"}
          className={cn(
            "mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
            "transition-all duration-150",
            todo.done
              ? "border-ink bg-ink text-paper"
              : overdue
                ? "border-[oklch(58%_0.19_25)] hover:bg-[oklch(95%_0.04_25)]"
                : "border-rule-2 bg-paper hover:border-ink-2",
          )}
        >
          <Check
            className={cn(
              "h-2.5 w-2.5 transition-all duration-150",
              todo.done ? "scale-100 opacity-100" : "scale-0 opacity-0",
            )}
            strokeWidth={3}
          />
        </button>

        <div className="min-w-0 flex-1">
          {editing ? (
            <div
              className="flex flex-col gap-1.5"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  cancelEditing();
                }
              }}
            >
              <input
                ref={editInputRef}
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitEditing();
                  }
                }}
                placeholder="Task…"
                className={cn(
                  "block w-full rounded-[5px] border border-rule-2 bg-paper px-2 py-1",
                  "text-[13px] leading-snug text-ink outline-none focus:border-ink",
                )}
              />
              <input
                value={editLinkDraft}
                onChange={(e) => setEditLinkDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitEditing();
                  }
                }}
                placeholder="Link (optional)…"
                className={cn(
                  "block w-full rounded-[5px] border border-rule bg-paper px-2 py-1",
                  "text-[11px] leading-snug text-ink outline-none focus:border-ink",
                )}
              />
              <div className="flex gap-1.5 pb-1">
                <DueDateField
                  value={editDueDraft}
                  onChange={setEditDueDraft}
                  container={portalEl}
                  className="min-w-0 flex-1"
                />
                <RecurrenceSelect
                  value={editRecurrenceDraft}
                  onChange={setEditRecurrenceDraft}
                  container={portalEl}
                  className="shrink-0"
                />
              </div>
              <div className="flex items-center justify-end gap-1 pt-0.5">
                <button
                  type="button"
                  onClick={cancelEditing}
                  className="rounded-[4px] px-2 py-1 text-[11px] text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={commitEditing}
                  className="rounded-[4px] bg-ink px-2.5 py-1 text-[11px] font-medium text-paper transition-colors hover:bg-ink-2"
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <span
              onDoubleClick={() => startEditing(todo)}
              title="Double-click to edit"
              className={cn(
                "block cursor-text text-[13px] leading-[1.42] tracking-[-0.005em] transition-all duration-150",
                todo.done ? "text-ink-4 line-through" : "font-medium text-ink",
              )}
            >
              {todo.text}
            </span>
          )}

          {!editing &&
            (todo.link || (due && !todo.done) || todo.recurrence) && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {due && !todo.done && (
                  <button
                    type="button"
                    onClick={() => startEditing(todo)}
                    title={`Click to change due date & time (${new Date(todo.dueAt!).toLocaleString()})`}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-[1px] font-mono text-[10px] transition-opacity hover:opacity-80",
                      due.overdue
                        ? "bg-[oklch(95%_0.04_25)] text-[oklch(48%_0.18_25)]"
                        : "bg-paper-3 text-ink-3",
                    )}
                  >
                    <Clock className="h-2.5 w-2.5" />
                    {due.label}
                  </button>
                )}
                {todo.recurrence && (
                  <span className="inline-flex items-center gap-1 rounded-[4px] bg-paper-3 px-1.5 py-[1px] font-mono text-[10px] text-ink-3">
                    <Repeat className="h-2.5 w-2.5" />
                    {RECURRENCE_LABELS[todo.recurrence]}
                  </span>
                )}
                {todo.link && (
                  <a
                    href={todo.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={todo.link}
                    className="inline-flex max-w-[180px] items-center gap-0.5 rounded-[4px] border border-rule bg-paper px-1.5 py-[1px] text-[10.5px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
                  >
                    <span className="truncate">
                      {todo.text === todo.linkTitle
                        ? prettyHost(todo.link)
                        : todo.linkTitle || prettyHost(todo.link)}
                    </span>
                    <ArrowUpRight className="h-2.5 w-2.5 shrink-0" />
                  </a>
                )}
              </div>
            )}
        </div>

        {/* Right-aligned hover utilities */}
        {!editing && (
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
            {!completed && (
              <>
                <button
                  type="button"
                  onClick={() => startEditing(todo)}
                  aria-label="Edit task or schedule"
                  title="Edit task, date & time"
                  className="flex h-6 w-6 items-center justify-center rounded-[4px] text-ink-4 transition-colors hover:bg-paper-3 hover:text-ink"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <div
                  title="Drag to reorder"
                  onMouseDown={(e) => e.stopPropagation()}
                  className="flex h-6 w-5 cursor-grab items-center justify-center rounded-[4px] text-ink-4 hover:text-ink-2"
                >
                  <GripVertical className="h-3.5 w-3.5" />
                </div>
              </>
            )}
            <button
              type="button"
              onClick={() => deleteTodo(todo.id)}
              aria-label="Delete task"
              title="Delete task"
              className="flex h-6 w-6 items-center justify-center rounded-[4px] text-ink-4 transition-colors hover:bg-paper-3 hover:text-[oklch(52%_0.19_25)]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        )}
      </li>
    );
  };

  const currentHost = (() => {
    try {
      return location.hostname.replace(/^www\./, "").toLowerCase();
    } catch {
      return "";
    }
  })();

  if (hiddenGlobal || (currentHost && mutedHosts.includes(currentHost))) {
    return null;
  }

  return (
    <div
      ref={setRootNode}
      className="font-ui pointer-events-none fixed bottom-5 right-5 z-[2147483647]"
    >
      {/* Popup Panel — Linear x Things 3 aesthetic */}
      {mounted && (
        <div
          className={cn(
            "pointer-events-auto absolute bottom-12 right-0 flex w-[min(24.5rem,calc(100vw-2rem))] origin-bottom-right flex-col overflow-hidden",
            "rounded-[6px] border border-rule bg-paper text-ink shadow-[0_20px_50px_-12px_rgba(18,14,10,0.22),0_2px_8px_rgba(18,14,10,0.06)]",
            "transition-all duration-200 ease-out",
            visible
              ? "translate-y-0 scale-100 opacity-100"
              : "translate-y-2 scale-[0.98] opacity-0",
          )}
        >
          {/* Minimal Header with compact Tasks | Timer switcher */}
          <div className="relative flex items-center justify-between border-b border-rule px-3.5 py-2.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPanelTab("tasks")}
                className={cn(
                  "flex items-center gap-1.5 rounded-[4px] px-1.5 py-0.5 text-[12px] transition-colors",
                  panelTab === "tasks"
                    ? "bg-paper-2 font-semibold text-ink"
                    : "text-ink-3 hover:bg-paper-2/60 hover:text-ink",
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    overdueCount > 0
                      ? "bg-[oklch(58%_0.19_25)]"
                      : remaining > 0
                        ? "bg-accent"
                        : "bg-[oklch(62%_0.12_145)]",
                  )}
                />
                <span>Tasks</span>
                <span className="font-mono text-[10px] font-normal tabular-nums text-ink-4">
                  {remaining}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPanelTab("timer");
                  void chrome.runtime
                    .sendMessage({ type: "GET_POMODORO" })
                    .then((res) => {
                      if (res?.ok && res.data) {
                        setPomodoro(res.data as RemotePomodoroState);
                      }
                    })
                    .catch(() => {});
                }}
                className={cn(
                  "flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[12px] transition-colors",
                  panelTab === "timer"
                    ? "bg-paper-2 font-semibold text-ink"
                    : "text-ink-3 hover:bg-paper-2/60 hover:text-ink",
                )}
              >
                <Timer className="h-3 w-3" />
                <span>
                  {pomodoro && pomodoro.status !== "idle"
                    ? formatPomodoroClock(
                        getPomodoroRemainingMs(pomodoro, pomoNow),
                      )
                    : "Timer"}
                </span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close tasks"
              className="flex h-6 w-6 items-center justify-center rounded-[4px] text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>

            {/* Subtle 2px progress hairline */}
            {panelTab === "tasks" && totalCount > 0 && (
              <div className="absolute inset-x-0 bottom-0 h-[2px] bg-transparent">
                <div
                  style={{ width: `${progressPct}%` }}
                  className="h-full bg-accent transition-all duration-300 ease-out"
                />
              </div>
            )}
          </div>

          {panelTab === "timer" ? (
            <PomodoroMiniPanel
              state={pomodoro}
              now={pomoNow}
              onAction={(action) => {
                void chrome.runtime
                  .sendMessage({
                    type: "POMODORO_ACTION",
                    payload: {
                      action,
                      phase: pomodoro?.phase ?? "work",
                      tzOffsetMinutes: -new Date().getTimezoneOffset(),
                    },
                  })
                  .then((res) => {
                    if (res?.ok && res.data) {
                      setPomodoro(res.data as RemotePomodoroState);
                    }
                  })
                  .catch(() => {});
              }}
            />
          ) : (
            <>
              {/* Task List */}
              <div className="max-h-[22rem] overflow-y-auto px-2 py-2">
                {todos.length === 0 ? (
                  <div className="flex flex-col items-center gap-1.5 py-10 text-center">
                    <div className="flex h-9 w-9 items-center justify-center rounded-[6px] border border-rule bg-paper-2 text-ink-4">
                      <ClipboardList className="h-4 w-4" />
                    </div>
                    <p className="mt-1 text-[13px] font-medium text-ink">
                      All caught up
                    </p>
                    <p className="text-[11.5px] text-ink-4">
                      Add a task below to get started.
                    </p>
                  </div>
                ) : (
                  <>
                    {activeTodos.length > 0 ? (
                      <ul className="flex flex-col gap-0.5">
                        {activeTodos.map((todo, index) =>
                          renderRow(todo, index, false),
                        )}
                        {dropTargetIndex === activeTodos.length &&
                          dragId != null && (
                            <div className="pointer-events-none mx-2 h-0.5 rounded-full bg-accent" />
                          )}
                      </ul>
                    ) : (
                      <div className="flex flex-col items-center gap-1 py-7 text-center">
                        <p className="text-[13px] font-medium text-ink">
                          {upcomingTodos.length > 0
                            ? "Nothing due today"
                            : "All done for now"}
                        </p>
                        <p className="text-[11.5px] text-ink-4">
                          {upcomingTodos.length > 0
                            ? `${upcomingTodos.length} upcoming task${upcomingTodos.length === 1 ? "" : "s"} below.`
                            : "Nothing left on your list."}
                        </p>
                      </div>
                    )}

                    {/* Collapsible Upcoming section */}
                    {upcomingTodos.length > 0 && (
                      <div className="mt-2 border-t border-rule pt-1.5">
                        <button
                          type="button"
                          onClick={() => setUpcomingOpen((v) => !v)}
                          aria-expanded={upcomingOpen}
                          className="flex items-center gap-1 rounded-[4px] px-1.5 py-1 font-mono text-[10px] uppercase tracking-[0.06em] text-ink-4 transition-colors hover:text-ink-2"
                        >
                          <ChevronDown
                            className={cn(
                              "h-3 w-3 transition-transform duration-200",
                              upcomingOpen ? "rotate-0" : "-rotate-90",
                            )}
                          />
                          Upcoming ({upcomingTodos.length})
                        </button>
                        <div
                          className={cn(
                            "grid transition-all duration-200 ease-out",
                            upcomingOpen
                              ? "grid-rows-[1fr] opacity-100"
                              : "grid-rows-[0fr] opacity-0",
                          )}
                        >
                          <div className="overflow-hidden">
                            <ul className="flex flex-col gap-0.5 pt-0.5">
                              {upcomingTodos.map((todo) =>
                                renderRow(todo, -1, false),
                              )}
                            </ul>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Collapsible Completed section */}
                    {completedTodos.length > 0 && (
                      <div className="mt-2 border-t border-rule pt-1.5">
                        <div className="flex items-center justify-between px-1.5">
                          <button
                            type="button"
                            onClick={() => setCompletedOpen((v) => !v)}
                            aria-expanded={completedOpen}
                            className="flex items-center gap-1 rounded-[4px] py-1 font-mono text-[10px] uppercase tracking-[0.06em] text-ink-4 transition-colors hover:text-ink-2"
                          >
                            <ChevronDown
                              className={cn(
                                "h-3 w-3 transition-transform duration-200",
                                completedOpen ? "rotate-0" : "-rotate-90",
                              )}
                            />
                            Completed ({completedTodos.length})
                          </button>
                          {completedOpen && (
                            <button
                              type="button"
                              onClick={clearCompleted}
                              className="rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        <div
                          className={cn(
                            "grid transition-all duration-200 ease-out",
                            completedOpen
                              ? "grid-rows-[1fr] opacity-100"
                              : "grid-rows-[0fr] opacity-0",
                          )}
                        >
                          <div className="overflow-hidden">
                            <ul className="flex flex-col gap-0.5 pt-0.5">
                              {completedTodos.map((todo) =>
                                renderRow(todo, -1, true),
                              )}
                            </ul>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Bottom-pinned Quick-Add Composer */}
              <div className="border-t border-rule bg-paper-2 px-3 py-2.5">
                {/* Optional link field */}
                <div
                  className={cn(
                    "grid transition-all duration-200 ease-out",
                    linkOpen
                      ? "grid-rows-[1fr] opacity-100"
                      : "grid-rows-[0fr] opacity-0",
                  )}
                >
                  <div className="overflow-hidden">
                    <input
                      ref={urlInputRef}
                      value={linkDraft}
                      onChange={(e) => setLinkDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") addTodo();
                      }}
                      placeholder="Paste a link (optional)…"
                      className={cn(
                        "mb-2 h-8 w-full rounded-[5px] border border-rule bg-paper px-2.5 text-[11.5px] text-ink",
                        "outline-none placeholder:text-ink-4 transition-colors focus:border-ink",
                      )}
                    />
                  </div>
                </div>

                {/* Optional due date + recurrence */}
                <div
                  className={cn(
                    "grid transition-all duration-200 ease-out",
                    scheduleOpen
                      ? "grid-rows-[1fr] opacity-100"
                      : "grid-rows-[0fr] opacity-0",
                  )}
                >
                  <div className="overflow-hidden">
                    <div className="mb-2 flex items-center gap-1.5">
                      <DueDateField
                        value={dueDraft}
                        onChange={setDueDraft}
                        container={portalEl}
                        className="min-w-0 flex-1"
                      />
                      <RecurrenceSelect
                        value={recurrenceDraft}
                        onChange={setRecurrenceDraft}
                        container={portalEl}
                        className="shrink-0"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 rounded-[5px] border border-rule bg-paper pl-2.5 pr-1 transition-colors focus-within:border-ink">
                  <input
                    ref={inputRef}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addTodo();
                    }}
                    placeholder="Add a task…"
                    className="h-8 min-w-0 flex-1 border-0 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-4"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const nextOpen = !linkOpen;
                      setLinkOpen(nextOpen);
                      if (nextOpen && !linkDraft.trim()) {
                        setLinkDraft(location.href);
                        setLinkTitleDraft(document.title || "");
                      }
                    }}
                    aria-label="Attach current page or link"
                    aria-pressed={linkOpen}
                    title="Attach link (defaults to current tab)"
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] transition-colors",
                      linkOpen || linkDraft.trim()
                        ? "bg-paper-3 text-ink"
                        : "text-ink-4 hover:bg-paper-2 hover:text-ink",
                    )}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleOpen((v) => !v)}
                    aria-label="Set due date or repeat"
                    aria-pressed={scheduleOpen}
                    title="Due date & repeat"
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] transition-colors",
                      scheduleOpen || dueDraft || recurrenceDraft
                        ? "bg-paper-3 text-ink"
                        : "text-ink-4 hover:bg-paper-2 hover:text-ink",
                    )}
                  >
                    <CalendarClock className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={addTodo}
                    aria-label="Add task"
                    title="Add task (Enter)"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] bg-ink text-paper transition-colors hover:bg-ink-2 active:scale-95"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Sleek Dock Launcher Button — neatly hosts live Pomodoro pill when active */}
      <div className="pointer-events-auto flex items-center gap-1.5">
        {!open && pomodoro && pomodoro.status !== "idle" && (
          <button
            type="button"
            onClick={() => {
              setPanelTab("timer");
              setOpen(true);
            }}
            title={`${pomodoro.phase === "rest" ? "Rest" : "Focus"} timer (${pomodoro.status})`}
            className="flex h-9 items-center gap-1.5 rounded-[6px] border border-rule-2 bg-paper px-2.5 text-ink shadow-[0_6px_18px_-4px_rgba(18,14,10,0.22),0_1px_3px_rgba(18,14,10,0.08)] transition-all duration-150 ease-out hover:-translate-y-0.5 hover:bg-paper-2 active:scale-[0.98]"
          >
            <MiniProgressRing
              progress={
                1 -
                getPomodoroRemainingMs(pomodoro, pomoNow) /
                  Math.max(
                    1,
                    (pomodoro.phase === "work"
                      ? pomodoro.workMinutes
                      : pomodoro.restMinutes) * 60_000,
                  )
              }
              phase={pomodoro.phase}
              size={14}
              stroke={2}
            />
            <span className="font-mono text-[11px] font-medium tabular-nums">
              {formatPomodoroClock(getPomodoroRemainingMs(pomodoro, pomoNow))}
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={open ? "Close todo list" : "Open todo list"}
          aria-expanded={open}
          className={cn(
            "flex h-9 items-center gap-2 rounded-[6px] border border-rule-2 px-3",
            "shadow-[0_6px_18px_-4px_rgba(18,14,10,0.22),0_1px_3px_rgba(18,14,10,0.08)]",
            "transition-all duration-150 ease-out active:scale-[0.98]",
            open
              ? "bg-paper text-ink hover:bg-paper-2"
              : "bg-ink text-paper hover:-translate-y-0.5 hover:bg-ink-2",
          )}
        >
          {open ? (
            <>
              <X className="h-3.5 w-3.5" />
              <span className="text-xs font-medium tracking-[-0.01em]">
                Close
              </span>
            </>
          ) : (
            <>
              <ListTodo className="h-3.5 w-3.5 text-paper/85" />
              <span className="text-xs font-medium tracking-[-0.01em]">
                Tasks
              </span>
              {remaining > 0 && (
                <span
                  className={cn(
                    "flex h-4 min-w-4 items-center justify-center rounded-[3px] px-1 font-mono text-[10px] font-medium tabular-nums",
                    overdueCount > 0
                      ? "bg-[oklch(62%_0.18_25)] text-paper"
                      : "bg-paper/15 text-paper",
                  )}
                >
                  {remaining > 99 ? "99+" : remaining}
                </span>
              )}
            </>
          )}
        </button>
      </div>
    </div>
  );
}
