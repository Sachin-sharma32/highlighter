export type TodoRecurrence = "daily" | "weekly" | "monthly";

/**
 * Compute the next occurrence timestamp for a recurring todo.
 * Clamps month-end dates properly (e.g. Jan 31 + 1 month -> Feb 28/29).
 */
export function nextRecurringDueAt(
  baseMs: number,
  recurrence: TodoRecurrence,
): number {
  const base = Number.isFinite(baseMs) ? baseMs : Date.now();
  const d = new Date(base);
  if (recurrence === "daily") {
    d.setDate(d.getDate() + 1);
  } else if (recurrence === "weekly") {
    d.setDate(d.getDate() + 7);
  } else if (recurrence === "monthly") {
    const dayOfMonth = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + 1);
    const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(dayOfMonth, maxDay));
  }
  return d.getTime();
}
