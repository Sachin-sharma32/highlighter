const NOTE_RESUME_STORAGE_KEY = "marginalia.tts.noteResume";
const MAX_SAVED_NOTE_RESUMES = 30;

export type NoteTtsResumePosition = {
  paragraphIndex: number;
  chunkIndex: number;
  updatedAt: number;
};

export type NoteTtsResumeMap = Record<string, NoteTtsResumePosition>;

export function readNoteResumeMap(): NoteTtsResumeMap {
  try {
    const raw = window.localStorage.getItem(NOTE_RESUME_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: NoteTtsResumeMap = {};
    for (const [id, entry] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const paragraphIndex = Number(rec.paragraphIndex);
      const chunkIndex = Number(rec.chunkIndex);
      const updatedAt = Number(rec.updatedAt);
      if (
        Number.isFinite(paragraphIndex) &&
        paragraphIndex >= 0 &&
        Number.isFinite(chunkIndex) &&
        chunkIndex >= 0
      ) {
        clean[id] = {
          paragraphIndex: Math.floor(paragraphIndex),
          chunkIndex: Math.floor(chunkIndex),
          updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
        };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function writeNoteResumeMap(map: NoteTtsResumeMap): NoteTtsResumeMap {
  const entries = Object.entries(map).sort(
    (a, b) => b[1].updatedAt - a[1].updatedAt,
  );
  const trimmed: NoteTtsResumeMap = {};
  for (const [id, pos] of entries.slice(0, MAX_SAVED_NOTE_RESUMES)) {
    trimmed[id] = pos;
  }
  try {
    window.localStorage.setItem(
      NOTE_RESUME_STORAGE_KEY,
      JSON.stringify(trimmed),
    );
  } catch {
    // Ignore storage write errors (private mode / quota).
  }
  return trimmed;
}

export function saveNoteResumePosition(
  prev: NoteTtsResumeMap,
  noteId: string,
  paragraphIndex: number,
  chunkIndex: number,
): NoteTtsResumeMap {
  return writeNoteResumeMap({
    ...prev,
    [noteId]: {
      paragraphIndex: Math.max(0, Math.floor(paragraphIndex)),
      chunkIndex: Math.max(0, Math.floor(chunkIndex)),
      updatedAt: Date.now(),
    },
  });
}

export function clearNoteResumePosition(
  prev: NoteTtsResumeMap,
  noteId: string,
): NoteTtsResumeMap {
  if (!(noteId in prev)) return prev;
  const next = { ...prev };
  delete next[noteId];
  return writeNoteResumeMap(next);
}
