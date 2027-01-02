import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { noteContentToText } from "./noteFormat";

export function computeNotePreview(
  content: string,
  type?: "note" | "whiteboard",
): string {
  if (type === "whiteboard") return "";
  if (!content) return "";
  return noteContentToText(content, type).slice(0, 240);
}

/**
 * Reads the full content of a note/whiteboard from `noteBodies`, falling back
 * to the legacy inline `note.content` field for unmigrated rows.
 */
export async function readNoteContent(
  ctx: QueryCtx | MutationCtx,
  note: { _id: Id<"notes">; content: string },
): Promise<string> {
  const body = await ctx.db
    .query("noteBodies")
    .withIndex("by_noteId", (q) => q.eq("noteId", note._id))
    .unique();
  return body ? body.content : note.content;
}

export async function writeNoteContent(
  ctx: MutationCtx,
  userId: Id<"users">,
  noteId: Id<"notes">,
  content: string,
  now = Date.now(),
): Promise<void> {
  const existing = await ctx.db
    .query("noteBodies")
    .withIndex("by_noteId", (q) => q.eq("noteId", noteId))
    .unique();
  if (existing) {
    await ctx.db.patch(existing._id, { content, updatedAt: now });
  } else {
    await ctx.db.insert("noteBodies", {
      userId,
      noteId,
      content,
      updatedAt: now,
    });
  }
}

export async function deleteNoteBody(
  ctx: MutationCtx,
  noteId: Id<"notes">,
): Promise<void> {
  const existing = await ctx.db
    .query("noteBodies")
    .withIndex("by_noteId", (q) => q.eq("noteId", noteId))
    .unique();
  if (existing) {
    await ctx.db.delete(existing._id);
  }
  const versions = await ctx.db
    .query("noteVersions")
    .withIndex("by_noteId_createdAt", (q) => q.eq("noteId", noteId))
    .collect();
  for (const version of versions) {
    await ctx.db.delete(version._id);
  }
}
