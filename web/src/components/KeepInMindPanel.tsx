import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  Check,
  Clock,
  MoonStar,
  Pencil,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { AutoResizeTextarea } from "@/components/ui/auto-textarea";
import { Switch } from "@/components/ui/switch";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useAppStore } from "@/store";
import { friendlyErrorMessage } from "@/lib/errors";
import {
  BUNNY_CADENCE_OPTIONS,
  BUNNY_QUICK_MINUTE_PRESETS,
  BUNNY_SCHEDULE_EVENT,
  BUNNY_STARTER_SUGGESTIONS,
  clampCustomIntervalMinutes,
  DEFAULT_CUSTOM_INTERVAL_MINUTES,
  formatNextPeekCountdown,
  isSnoozed,
  MAX_CUSTOM_INTERVAL_MINUTES,
  MIN_CUSTOM_INTERVAL_MINUTES,
  readBunnyNextPeekAt,
  resetBunnyNextPeekFromNow,
  type BunnyCadence,
  type BunnyReminderItem,
} from "@/lib/bunny";
import { BunnyEarsIcon } from "@/components/MarginBunny";

export function KeepInMindPanel() {
  const isMobile = useIsMobile();
  const config = useQuery(api.bunny.getConfig);
  const createReminder = useMutation(api.bunny.createReminder);
  const updateReminder = useMutation(api.bunny.updateReminder);
  const removeReminder = useMutation(api.bunny.removeReminder);
  const updateSettings = useMutation(api.bunny.updateSettings);
  const summonBunny = useAppStore((s) => s.summonBunny);

  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [customMinutesDraft, setCustomMinutesDraft] = useState(
    String(DEFAULT_CUSTOM_INTERVAL_MINUTES),
  );
  const [savingMinutes, setSavingMinutes] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [scheduleTick, setScheduleTick] = useState(0);

  const isLoading = config === undefined;
  const reminders = (config?.reminders ?? []) as BunnyReminderItem[];
  const cadence: BunnyCadence = config?.cadence ?? "gentle";
  const intervalMinutes: number =
    config?.intervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;
  const snoozed = isSnoozed(config?.snoozedUntil, now);
  const activeCount = reminders.filter((r) => r.enabled).length;

  useEffect(() => {
    setCustomMinutesDraft(String(intervalMinutes));
  }, [intervalMinutes]);

  useEffect(() => {
    const sync = () => {
      setNow(Date.now());
      setScheduleTick((n) => n + 1);
    };
    const id = window.setInterval(sync, 15_000);
    window.addEventListener(BUNNY_SCHEDULE_EVENT, sync);
    return () => {
      window.clearInterval(id);
      window.removeEventListener(BUNNY_SCHEDULE_EVENT, sync);
    };
  }, []);

  // Prefer shared Convex schedule so countdown stays identical across website & desktop.
  void scheduleTick;
  const nextPeekAt =
    !snoozed && activeCount > 0
      ? (config?.nextPeekAt ??
        readBunnyNextPeekAt(cadence, intervalMinutes, now))
      : null;
  const nextPeekLabel = formatNextPeekCountdown(nextPeekAt, now);

  async function handleAdd(textToAdd: string) {
    const clean = textToAdd.trim();
    if (!clean || submitting) return;
    setSubmitting(true);
    try {
      await createReminder({ text: clean });
      setDraft("");
      toast.success("Added to Margin Bunny");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t add reminder."));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await handleAdd(draft);
  }

  async function handleToggle(item: BunnyReminderItem) {
    try {
      await updateReminder({
        id: item._id as Id<"bunnyReminders">,
        enabled: !item.enabled,
      });
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update reminder."));
    }
  }

  async function handleCommitEdit(item: BunnyReminderItem) {
    const clean = editDraft.trim();
    if (!clean) {
      toast.error("Reminder text cannot be empty.");
      return;
    }
    try {
      await updateReminder({
        id: item._id as Id<"bunnyReminders">,
        text: clean,
      });
      setEditingId(null);
      toast.success("Reminder updated");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update reminder."));
    }
  }

  async function handleDelete(item: BunnyReminderItem) {
    try {
      await removeReminder({ id: item._id as Id<"bunnyReminders"> });
      toast.success("Reminder removed");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t remove reminder."));
    }
  }

  async function handleCadenceChange(next: BunnyCadence) {
    try {
      if (next === "custom") {
        const mins = clampCustomIntervalMinutes(
          Number(customMinutesDraft) || intervalMinutes,
        );
        await updateSettings({ cadence: "custom", intervalMinutes: mins });
        resetBunnyNextPeekFromNow("custom", mins);
        toast.success(`Margin Bunny set to every ${mins} min`);
      } else {
        await updateSettings({ cadence: next });
        resetBunnyNextPeekFromNow(next, intervalMinutes);
        const meta = BUNNY_CADENCE_OPTIONS.find((o) => o.value === next);
        toast.success(`Margin Bunny set to ${meta?.label ?? next}`);
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update cadence."));
    }
  }

  async function handleSaveCustomMinutes(rawMinutes: number) {
    if (savingMinutes) return;
    const clamped = clampCustomIntervalMinutes(rawMinutes);
    setCustomMinutesDraft(String(clamped));
    setSavingMinutes(true);
    try {
      await updateSettings({ cadence: "custom", intervalMinutes: clamped });
      resetBunnyNextPeekFromNow("custom", clamped);
      toast.success(
        `Margin Bunny will peek every ${clamped} minute${clamped === 1 ? "" : "s"}`,
      );
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t save custom interval."));
    } finally {
      setSavingMinutes(false);
    }
  }

  async function handleWakeUp() {
    try {
      await updateSettings({ snoozedUntil: null });
      toast.success("Margin Bunny is awake again");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t wake Margin Bunny."));
    }
  }

  const unusedSuggestions = BUNNY_STARTER_SUGGESTIONS.filter(
    (s) => !reminders.some((r) => r.text.toLowerCase() === s.toLowerCase()),
  );

  return (
    <div className="space-y-6" data-testid="keep-in-mind-panel">
      {/* Margin Bunny controls card */}
      <section className="rounded-2xl border border-rule bg-paper-2/60 p-4 shadow-paper-1">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rule bg-paper text-accent-2 shadow-paper-1">
              <BunnyEarsIcon size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-medium text-ink">
                  Margin Bunny
                </h2>
                <span className="rounded-full border border-rule bg-paper px-2 py-0.5 font-mono text-[10px] text-ink-3">
                  {activeCount} active
                </span>
                {nextPeekLabel && (
                  <span
                    data-testid="bunny-next-peek-badge"
                    className="inline-flex items-center gap-1 rounded-full border border-rule bg-paper px-2 py-0.5 font-mono text-[10px] text-ink-4"
                  >
                    <Clock size={10} className="text-accent-2" />
                    {nextPeekLabel}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-3">
                Peeks gently from the right margin with things you tend to
                forget. Never interrupts while typing or during Pomodoro focus.
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={summonBunny}
            data-testid="bunny-peek-now-button"
            className="h-8 gap-1.5 rounded-lg border-rule bg-paper px-3 text-xs text-ink hover:border-rule-2 hover:bg-paper-2"
          >
            <Sparkles size={12} className="text-accent-2" />
            Peek now
          </Button>
        </div>

        {/* Cadence segmented picker */}
        <div className="mt-4">
          <div className="mb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-4">
            Peek cadence
          </div>
          <div
            className="grid grid-cols-[repeat(auto-fit,minmax(108px,1fr))] gap-1.5"
            role="radiogroup"
            aria-label="Margin Bunny cadence"
          >
            {BUNNY_CADENCE_OPTIONS.map((opt) => {
              const selected = cadence === opt.value;
              const desc =
                opt.value === "custom"
                  ? `Every ${intervalMinutes} min & breaks.`
                  : opt.description;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`bunny-cadence-${opt.value}`}
                  onClick={() => void handleCadenceChange(opt.value)}
                  className={`rounded-xl border px-3 py-2 text-left transition-all ${
                    selected
                      ? "border-[oklch(62%_0.16_40_/_0.55)] bg-paper shadow-paper-1"
                      : "border-rule bg-paper/60 hover:border-rule-2 hover:bg-paper"
                  }`}
                >
                  <div
                    className={`text-xs font-medium ${selected ? "text-ink" : "text-ink-2"}`}
                  >
                    {opt.label}
                  </div>
                  <div className="mt-0.5 text-[10px] leading-snug text-ink-4">
                    {desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom interval in minutes control */}
        {cadence === "custom" && (
          <div
            data-testid="bunny-custom-interval-panel"
            className="mt-3 space-y-2.5 rounded-xl border border-rule bg-paper p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="bunny-custom-minutes"
                className="text-xs font-medium text-ink"
              >
                Peek every
              </label>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSaveCustomMinutes(Number(customMinutesDraft));
                }}
                className="flex items-center gap-2"
              >
                <input
                  id="bunny-custom-minutes"
                  data-testid="bunny-custom-minutes-input"
                  type="number"
                  min={MIN_CUSTOM_INTERVAL_MINUTES}
                  max={MAX_CUSTOM_INTERVAL_MINUTES}
                  step={1}
                  value={customMinutesDraft}
                  onChange={(e) => setCustomMinutesDraft(e.target.value)}
                  className="h-8 w-20 rounded-lg border border-rule bg-paper-2 px-2.5 text-center font-mono text-xs text-ink outline-none focus:border-rule-2"
                />
                <span className="font-mono text-[11px] text-ink-4">min</span>
                <Button
                  type="submit"
                  size="sm"
                  disabled={savingMinutes}
                  data-testid="bunny-custom-minutes-save"
                  className="h-8 rounded-lg bg-ink px-3 text-xs text-paper hover:bg-ink-2"
                >
                  Apply
                </Button>
              </form>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {BUNNY_QUICK_MINUTE_PRESETS.map((mins) => {
                const isActive = intervalMinutes === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => void handleSaveCustomMinutes(mins)}
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                      isActive
                        ? "border-accent/50 bg-accent-tint font-medium text-accent-2"
                        : "border-rule bg-paper-2 text-ink-3 hover:border-rule-2 hover:text-ink"
                    }`}
                  >
                    {mins}m
                  </button>
                );
              })}
              <span className="ml-auto font-mono text-[10px] text-ink-4">
                {MIN_CUSTOM_INTERVAL_MINUTES}–{MAX_CUSTOM_INTERVAL_MINUTES} min
              </span>
            </div>
          </div>
        )}

        {/* Snoozed notice */}
        {snoozed && (
          <div
            data-testid="bunny-snoozed-banner"
            className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-rule bg-paper px-3 py-2 text-xs text-ink-3"
          >
            <span className="inline-flex items-center gap-1.5">
              <MoonStar size={13} className="text-accent-2" />
              Snoozed for the rest of today.
            </span>
            <button
              type="button"
              onClick={() => void handleWakeUp()}
              data-testid="bunny-wake-button"
              className="inline-flex items-center gap-1 rounded-md bg-paper-2 px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-paper-3"
            >
              <Sun size={11} />
              Wake up
            </button>
          </div>
        )}
      </section>

      {/* Quick-add multiline reminder form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="rounded-2xl border border-rule bg-paper-2/60 p-3.5 shadow-paper-1"
      >
        <div className="flex items-start gap-2">
          <AutoResizeTextarea
            data-testid="bunny-reminder-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={400}
            rows={1}
            submitOnEnter={!isMobile}
            onSubmitKey={() => void handleAdd(draft)}
            placeholder="Add something you constantly forget… (Shift+Enter for new line)"
            className="min-h-[32px] flex-1 bg-transparent px-1 py-1.5 text-[14px] text-ink"
          />
          <Button
            type="submit"
            size="sm"
            disabled={!draft.trim() || submitting}
            data-testid="bunny-reminder-add-button"
            className="mt-0.5 h-8 shrink-0 gap-1 rounded-lg bg-ink px-3 text-xs text-paper hover:bg-ink-2"
          >
            <Plus size={13} /> Add
          </Button>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-ink-4">
          {!isMobile ? (
            <span>Press Enter to add · Shift+Enter for a new line</span>
          ) : (
            <span />
          )}
          {draft.length > 260 && (
            <span className="font-mono text-[10px] tabular-nums">
              {draft.length}/400
            </span>
          )}
        </div>
      </form>

      {/* Saved reminders list */}
      {isLoading ? (
        <div className="space-y-2">
          <div className="skeleton h-12 w-full rounded-xl" />
          <div className="skeleton h-12 w-full rounded-xl" />
        </div>
      ) : reminders.length > 0 ? (
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-ink-4">
            Your Margin Notes
            <span className="rounded-full bg-paper-2 px-1.5 py-0.5 text-[10px] tabular-nums text-ink-3">
              {reminders.length}
            </span>
          </h3>
          <ul className="space-y-2" data-testid="bunny-reminders-list">
            {reminders.map((item) => {
              const isEditing = editingId === item._id;
              if (isEditing) {
                return (
                  <li
                    key={item._id}
                    className="rounded-xl border border-rule-2 bg-paper-2/70 p-3"
                  >
                    <div className="flex flex-col gap-2">
                      <AutoResizeTextarea
                        autoFocus
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        maxLength={400}
                        rows={2}
                        submitOnEnter={!isMobile}
                        onSubmitKey={() => void handleCommitEdit(item)}
                        onEscapeKey={() => setEditingId(null)}
                        className="w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-rule-2"
                      />
                      <div className="flex items-center justify-between gap-2">
                        {!isMobile ? (
                          <span className="text-[10.5px] text-ink-4">
                            Enter to save · Shift+Enter for new line
                          </span>
                        ) : (
                          <span />
                        )}
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingId(null)}
                            className="h-8 px-2.5 text-xs text-ink-3"
                          >
                            <X size={12} /> Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => void handleCommitEdit(item)}
                            className="h-8 gap-1 bg-ink px-2.5 text-xs text-paper hover:bg-ink-2"
                          >
                            <Check size={12} /> Save
                          </Button>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              }

              return (
                <li
                  key={item._id}
                  data-testid={`bunny-reminder-row-${item._id}`}
                  className={`group flex items-start gap-3 rounded-xl border border-rule bg-paper px-3.5 py-3 transition-colors hover:border-rule-2 ${
                    !item.enabled ? "opacity-60" : ""
                  }`}
                >
                  <div className="pt-0.5">
                    <Switch
                      checked={item.enabled}
                      onCheckedChange={() => void handleToggle(item)}
                      aria-label={`${item.enabled ? "Pause" : "Enable"} "${item.text}"`}
                    />
                  </div>
                  <span
                    className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-[14px] leading-snug ${
                      item.enabled ? "text-ink" : "text-ink-3 line-through"
                    }`}
                  >
                    {item.text}
                  </span>
                  <div className="flex shrink-0 items-center gap-1 opacity-70 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(item._id);
                        setEditDraft(item.text);
                      }}
                      aria-label={`Edit "${item.text}"`}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-ink-4 hover:bg-paper-2 hover:text-ink"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      aria-label={`Delete "${item.text}"`}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-ink-4 hover:bg-paper-2 hover:text-red-500"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <div className="rounded-2xl border border-dashed border-rule-2 bg-paper-2/40 p-6 text-center">
          <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-paper text-accent-2 shadow-paper-1">
            <BunnyEarsIcon size={20} />
          </div>
          <p className="font-display text-base text-ink">
            Nothing in the margin yet
          </p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-ink-3">
            Add small habits, posture checks, or principles you keep forgetting.
            The Margin Bunny will peek in from the edge of your screen to gently
            remind you.
          </p>
        </div>
      )}

      {/* One-click starter suggestions */}
      {unusedSuggestions.length > 0 && (
        <section className="space-y-2">
          <div className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-4">
            Quick ideas to try
          </div>
          <div className="flex flex-wrap gap-1.5">
            {unusedSuggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => void handleAdd(suggestion)}
                className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-3 py-1 text-xs text-ink-3 transition-colors hover:border-rule-2 hover:bg-paper-2 hover:text-ink"
              >
                <Plus size={11} className="text-accent-2" />
                {suggestion}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
