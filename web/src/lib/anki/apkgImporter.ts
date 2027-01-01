import JSZip from "jszip";
import * as fzstd from "fzstd";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  decodeDeckConfig,
  decodeDeckKind,
  decodeMediaEntries,
  decodeNotetypeConfig,
  decodeTemplateConfig,
} from "./protobuf";
import { extractReferencedMedia } from "./templateRenderer";

export interface ImportProgress {
  phase: "reading" | "parsing" | "decks" | "media" | "cards" | "done";
  message: string;
  current: number;
  total: number;
}

export interface ImportSummary {
  format: "anki21b (Schema 18)" | "anki21 (Schema 11)" | "anki2 (Schema 11)";
  decksImported: number;
  notetypesImported: number;
  notesImported: number;
  notesSkipped: number;
  cardsImported: number;
  mediaUploaded: number;
  mediaSkipped: number;
  mediaUnsupported: number;
  mediaFailed: number;
}

interface ParsedDeck {
  ankiDeckId: string;
  name: string;
  description?: string;
  desiredRetention?: number;
  learningSteps?: string[];
  relearningSteps?: string[];
  newPerDay?: number;
  reviewsPerDay?: number;
  maximumInterval?: number;
  buryNewSiblings?: boolean;
  buryReviewSiblings?: boolean;
  fsrsWeights?: number[];
}

interface ParsedNotetype {
  ankiModelId: string;
  name: string;
  isCloze: boolean;
  fields: string[];
  css: string;
  templates: { name: string; qfmt: string; afmt: string; ord: number }[];
}

interface ParsedNote {
  ankiNoteId: string;
  guid: string;
  ankiModelId: string;
  fields: string[];
  tags: string[];
}

interface ParsedCard {
  ankiCardId: string;
  ankiNoteId: string;
  ankiDeckId: string;
  templateOrd: number;
  state: "new" | "learning" | "review" | "relearning";
  queue: "new" | "learning" | "review" | "suspended" | "buried";
  dueAt: number;
  newOrder: number;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningStep: number;
  reps: number;
  lapses: number;
  easeFactor?: number;
  lastReviewAt?: number;
  flags?: number;
}

export interface ApkgImportApi {
  importDecks: (args: {
    decks: ParsedDeck[];
  }) => Promise<Record<string, Id<"flashcardDecks">>>;
  importNotetypes: (args: {
    notetypes: ParsedNotetype[];
  }) => Promise<Record<string, Id<"flashcardNotetypes">>>;
  importNoteCardsBatch: (args: {
    notes: {
      ankiNoteId: string;
      guid: string;
      notetypeId: Id<"flashcardNotetypes">;
      fields: string[];
      tags: string[];
    }[];
    cards: {
      ankiCardId: string;
      ankiNoteId: string;
      deckId: Id<"flashcardDecks">;
      templateOrd: number;
      state: "new" | "learning" | "review" | "relearning";
      queue: "new" | "learning" | "review" | "suspended" | "buried";
      dueAt: number;
      newOrder: number;
      stability: number;
      difficulty: number;
      scheduledDays: number;
      learningStep: number;
      reps: number;
      lapses: number;
      easeFactor?: number;
      lastReviewAt?: number;
      flags?: number;
    }[];
  }) => Promise<{
    notesImported: number;
    notesSkipped: number;
    cardsImported: number;
  }>;
  getExistingMediaNames: (filenames: string[]) => Promise<string[]>;
  generateMediaUploadUrlsBatch: (count: number) => Promise<string[]>;
  registerMediaBatch: (
    items: {
      filename: string;
      storageId: Id<"_storage">;
      contentType: string;
    }[],
  ) => Promise<{ registered: number; failed: number }>;
}

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

function isZstd(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === ZSTD_MAGIC[0] &&
    bytes[1] === ZSTD_MAGIC[1] &&
    bytes[2] === ZSTD_MAGIC[2] &&
    bytes[3] === ZSTD_MAGIC[3]
  );
}

function maybeDecompressZstd(bytes: Uint8Array): Uint8Array {
  return isZstd(bytes) ? fzstd.decompress(bytes) : bytes;
}

function minutesToStepLabel(mins: number): string {
  if (!Number.isFinite(mins) || mins <= 0) return "10m";
  if (mins >= 1440 && Math.abs(mins % 1440) < 0.01) {
    return `${Math.round(mins / 1440)}d`;
  }
  if (mins >= 60 && Math.abs(mins % 60) < 0.01) {
    return `${Math.round(mins / 60)}h`;
  }
  const rounded = mins < 1 ? Number(mins.toFixed(2)) : Math.round(mins);
  return `${rounded}m`;
}

function guessMimeType(filename: string): string | null {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    avif: "image/avif",
    svg: "image/svg+xml",
    bmp: "image/bmp",
    ico: "image/x-icon",
    tif: "image/tiff",
    tiff: "image/tiff",
    mp3: "audio/mpeg",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/ogg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    mp4: "audio/mp4",
    aac: "audio/aac",
    flac: "audio/flac",
    webm: "audio/webm",
    "3gp": "audio/3gpp",
  };
  return map[ext] ?? null;
}

function tableExists(db: Database, name: string): boolean {
  const res = db.exec(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='${name.replace(/'/g, "")}'`,
  );
  return res.length > 0 && res[0].values.length > 0;
}

function asBytes(val: SqlValue): Uint8Array {
  if (val instanceof Uint8Array) return val;
  return new Uint8Array(0);
}

function parseSchema18Metadata(db: Database): {
  decks: ParsedDeck[];
  notetypes: ParsedNotetype[];
} {
  const dconfMap = new Map<string, ReturnType<typeof decodeDeckConfig>>();
  if (tableExists(db, "deck_config")) {
    const res = db.exec("SELECT id, config FROM deck_config");
    if (res.length > 0) {
      for (const row of res[0].values) {
        const id = String(row[0]);
        const cfg = decodeDeckConfig(asBytes(row[1]));
        dconfMap.set(id, cfg);
      }
    }
  }

  const decks: ParsedDeck[] = [];
  if (tableExists(db, "decks")) {
    const res = db.exec("SELECT id, name, kind FROM decks");
    if (res.length > 0) {
      for (const row of res[0].values) {
        const id = String(row[0]);
        // Anki Schema 18 uses ASCII unit separator `\x1f` for parent::child deck hierarchy.
        const name = String(row[1] ?? "")
          .split("\x1f")
          .join("::");
        const kind = decodeDeckKind(asBytes(row[2]));
        const cfg = kind.configId ? dconfMap.get(kind.configId) : undefined;
        decks.push({
          ankiDeckId: id,
          name,
          description: kind.description || undefined,
          desiredRetention:
            kind.desiredRetention ?? cfg?.desiredRetention ?? 0.9,
          learningSteps:
            cfg && cfg.learnSteps.length > 0
              ? cfg.learnSteps.map(minutesToStepLabel)
              : ["1m", "10m"],
          relearningSteps:
            cfg && cfg.relearnSteps.length > 0
              ? cfg.relearnSteps.map(minutesToStepLabel)
              : ["10m"],
          newPerDay: kind.newLimit ?? cfg?.newPerDay ?? 20,
          reviewsPerDay: kind.reviewLimit ?? cfg?.reviewsPerDay ?? 200,
          maximumInterval: cfg?.maximumInterval ?? 36500,
          buryNewSiblings: cfg?.buryNew ?? true,
          buryReviewSiblings: cfg?.buryReviews ?? true,
          fsrsWeights:
            cfg && cfg.fsrsParams6.length === 21 ? cfg.fsrsParams6 : undefined,
        });
      }
    }
  }

  const fieldsByNt = new Map<string, { ord: number; name: string }[]>();
  if (tableExists(db, "fields")) {
    const res = db.exec(
      "SELECT ntid, ord, name FROM fields ORDER BY ntid, ord",
    );
    if (res.length > 0) {
      for (const row of res[0].values) {
        const ntid = String(row[0]);
        const list = fieldsByNt.get(ntid) ?? [];
        list.push({ ord: Number(row[1]), name: String(row[2] ?? "") });
        fieldsByNt.set(ntid, list);
      }
    }
  }

  const templatesByNt = new Map<
    string,
    { name: string; qfmt: string; afmt: string; ord: number }[]
  >();
  if (tableExists(db, "templates")) {
    const res = db.exec(
      "SELECT ntid, ord, name, config FROM templates ORDER BY ntid, ord",
    );
    if (res.length > 0) {
      for (const row of res[0].values) {
        const ntid = String(row[0]);
        const ord = Number(row[1]);
        const name = String(row[2] ?? `Card ${ord + 1}`);
        const cfg = decodeTemplateConfig(asBytes(row[3]));
        const list = templatesByNt.get(ntid) ?? [];
        list.push({ name, ord, qfmt: cfg.qfmt, afmt: cfg.afmt });
        templatesByNt.set(ntid, list);
      }
    }
  }

  const notetypes: ParsedNotetype[] = [];
  if (tableExists(db, "notetypes")) {
    const res = db.exec("SELECT id, name, config FROM notetypes");
    if (res.length > 0) {
      for (const row of res[0].values) {
        const id = String(row[0]);
        const name = String(row[1] ?? "Imported Note");
        const cfg = decodeNotetypeConfig(asBytes(row[2]));
        const fieldList = (fieldsByNt.get(id) ?? []).sort(
          (a, b) => a.ord - b.ord,
        );
        const tmplList = (templatesByNt.get(id) ?? []).sort(
          (a, b) => a.ord - b.ord,
        );
        notetypes.push({
          ankiModelId: id,
          name,
          isCloze: cfg.isCloze,
          fields: fieldList.map((f) => f.name),
          css: cfg.css,
          templates: tmplList,
        });
      }
    }
  }

  return { decks, notetypes };
}

function parseSchema11Metadata(db: Database): {
  decks: ParsedDeck[];
  notetypes: ParsedNotetype[];
} {
  const res = db.exec("SELECT models, decks, dconf FROM col LIMIT 1");
  if (res.length === 0 || res[0].values.length === 0) {
    throw new Error("Invalid Anki database: missing collection metadata row.");
  }

  const modelsRaw = JSON.parse(String(res[0].values[0][0] ?? "{}")) as Record<
    string,
    {
      id: number | string;
      name?: string;
      type?: number;
      css?: string;
      flds?: { name: string; ord: number }[];
      tmpls?: { name: string; ord: number; qfmt?: string; afmt?: string }[];
    }
  >;
  const decksRaw = JSON.parse(String(res[0].values[0][1] ?? "{}")) as Record<
    string,
    {
      id: number | string;
      name?: string;
      desc?: string;
      conf?: number | string;
    }
  >;
  const dconfRaw = JSON.parse(String(res[0].values[0][2] ?? "{}")) as Record<
    string,
    {
      desiredRetention?: number;
      fsrsWeights?: number[];
      new?: { delays?: number[]; perDay?: number; bury?: boolean };
      rev?: { maxIvl?: number; perDay?: number; bury?: boolean };
      lapse?: { delays?: number[] };
    }
  >;

  const decks: ParsedDeck[] = Object.values(decksRaw).map((d) => {
    const conf = d.conf !== undefined ? dconfRaw[String(d.conf)] : undefined;
    return {
      ankiDeckId: String(d.id),
      name: d.name ?? "Default",
      description: d.desc || undefined,
      desiredRetention:
        typeof conf?.desiredRetention === "number"
          ? conf.desiredRetention
          : 0.9,
      learningSteps:
        conf?.new?.delays && conf.new.delays.length > 0
          ? conf.new.delays.map(minutesToStepLabel)
          : ["1m", "10m"],
      relearningSteps:
        conf?.lapse?.delays && conf.lapse.delays.length > 0
          ? conf.lapse.delays.map(minutesToStepLabel)
          : ["10m"],
      newPerDay: conf?.new?.perDay ?? 20,
      reviewsPerDay: conf?.rev?.perDay ?? 200,
      maximumInterval: conf?.rev?.maxIvl ?? 36500,
      buryNewSiblings: conf?.new?.bury ?? true,
      buryReviewSiblings: conf?.rev?.bury ?? true,
      fsrsWeights:
        Array.isArray(conf?.fsrsWeights) && conf.fsrsWeights.length === 21
          ? conf.fsrsWeights
          : undefined,
    };
  });

  const notetypes: ParsedNotetype[] = Object.values(modelsRaw).map((m) => ({
    ankiModelId: String(m.id),
    name: m.name ?? "Imported Note",
    isCloze: m.type === 1,
    fields: (m.flds ?? [])
      .slice()
      .sort((a, b) => a.ord - b.ord)
      .map((f) => f.name),
    css: m.css ?? "",
    templates: (m.tmpls ?? [])
      .slice()
      .sort((a, b) => a.ord - b.ord)
      .map((t) => ({
        name: t.name ?? `Card ${t.ord + 1}`,
        ord: t.ord,
        qfmt: t.qfmt ?? "",
        afmt: t.afmt ?? "",
      })),
  }));

  return { decks, notetypes };
}

/**
 * Estimate FSRS stability/difficulty when importing a legacy SM-2 review card
 * that does not yet carry Anki's native FSRS `data` JSON (`{ s, d }`).
 */
function sm2ToFsrsSeed(
  scheduledDays: number,
  easePermille: number,
): { stability: number; difficulty: number } {
  const stability = Math.max(0.5, scheduledDays);
  // Ease permille typically ranges 1300 (130%) to 3500 (350%), default 2500.
  const d = 10 - (easePermille - 1300) / 250;
  const difficulty = Math.max(1, Math.min(10, Number(d.toFixed(3))));
  return { stability, difficulty };
}

export async function importApkgFile(
  file: File,
  api: ApkgImportApi,
  onProgress: (p: ImportProgress) => void,
): Promise<ImportSummary> {
  onProgress({
    phase: "reading",
    message: "Opening .apkg archive…",
    current: 0,
    total: 1,
  });

  const zip = await JSZip.loadAsync(file);

  // Locate the highest-fidelity collection database present in the package.
  let dbFile = zip.file("collection.anki21b");
  let format: ImportSummary["format"] = "anki21b (Schema 18)";
  if (!dbFile) {
    dbFile = zip.file("collection.anki21");
    format = "anki21 (Schema 11)";
  }
  if (!dbFile) {
    dbFile = zip.file("collection.anki2");
    format = "anki2 (Schema 11)";
  }
  if (!dbFile) {
    throw new Error(
      "Could not find collection.anki21b, collection.anki21, or collection.anki2 inside this archive.",
    );
  }

  onProgress({
    phase: "parsing",
    message: `Reading ${format} database…`,
    current: 0,
    total: 1,
  });

  const rawDbBytes = await dbFile.async("uint8array");
  const sqliteBytes = maybeDecompressZstd(rawDbBytes);

  const SQL = await initSqlJs({
    locateFile: () => "/sql-wasm.wasm",
  });
  const db = new SQL.Database(sqliteBytes);

  let decks: ParsedDeck[];
  let notetypes: ParsedNotetype[];
  let notes: ParsedNote[] = [];
  let cards: ParsedCard[] = [];

  try {
    const crtRes = db.exec("SELECT crt FROM col LIMIT 1");
    const crtSec =
      crtRes.length > 0 && crtRes[0].values.length > 0
        ? Number(crtRes[0].values[0][0] ?? Math.floor(Date.now() / 1000))
        : Math.floor(Date.now() / 1000);

    const isSchema18 = tableExists(db, "notetypes") && tableExists(db, "decks");
    const meta = isSchema18
      ? parseSchema18Metadata(db)
      : parseSchema11Metadata(db);
    decks = meta.decks;
    notetypes = meta.notetypes;

    const noteRes = db.exec("SELECT id, guid, mid, tags, flds FROM notes");
    if (noteRes.length > 0) {
      notes = noteRes[0].values.map((row) => ({
        ankiNoteId: String(row[0]),
        guid: String(row[1] ?? row[0]),
        ankiModelId: String(row[2]),
        tags: String(row[3] ?? "")
          .trim()
          .split(/\s+/)
          .filter(Boolean),
        fields: String(row[4] ?? "").split("\x1f"),
      }));
    }

    const nowMs = Date.now();
    const cardRes = db.exec(
      "SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses, flags, data FROM cards",
    );
    if (cardRes.length > 0) {
      cards = cardRes[0].values.map((row) => {
        const ankiCardId = String(row[0]);
        const ankiNoteId = String(row[1]);
        const ankiDeckId = String(row[2]);
        const templateOrd = Number(row[3] ?? 0);
        const type = Number(row[4] ?? 0);
        const rawQueue = Number(row[5] ?? 0);
        const due = Number(row[6] ?? 0);
        const ivl = Number(row[7] ?? 0);
        const factor = Number(row[8] ?? 2500);
        const reps = Number(row[9] ?? 0);
        const lapses = Number(row[10] ?? 0);
        const flags = Number(row[11] ?? 0);
        const dataStr = String(row[12] ?? "");

        const state: ParsedCard["state"] =
          type === 1
            ? "learning"
            : type === 2
              ? "review"
              : type === 3
                ? "relearning"
                : "new";

        const queue: ParsedCard["queue"] =
          rawQueue === -1
            ? "suspended"
            : rawQueue === -2 || rawQueue === -3
              ? "buried"
              : state === "new"
                ? "new"
                : state === "review"
                  ? "review"
                  : "learning";

        let dueAt: number;
        let newOrder = 0;
        let scheduledDays = 0;
        let lastReviewAt: number | undefined;

        if (state === "new") {
          newOrder = due;
          dueAt = nowMs;
        } else if (state === "learning" || state === "relearning") {
          if (rawQueue === 3) {
            dueAt = (crtSec + due * 86_400) * 1000;
          } else {
            dueAt = due > 1_000_000_000 ? due * 1000 : nowMs;
          }
          scheduledDays = ivl > 0 ? ivl : 0;
          // Anchor lastReviewAt <= nowMs so FSRS elapsedDays is never negative
          // when an imported learning card has a future dueAt.
          lastReviewAt = Math.min(dueAt, nowMs);
        } else {
          dueAt = (crtSec + due * 86_400) * 1000;
          scheduledDays = Math.max(1, ivl);
          lastReviewAt = Math.min(dueAt - scheduledDays * 86_400_000, nowMs);
        }

        let stability = 0;
        let difficulty = 0;
        if (dataStr) {
          try {
            const parsed = JSON.parse(dataStr) as { s?: number; d?: number };
            if (typeof parsed.s === "number" && parsed.s > 0) {
              stability = Math.max(0.001, Math.min(36500, parsed.s));
            }
            if (typeof parsed.d === "number" && parsed.d > 0) {
              difficulty = Math.max(1, Math.min(10, parsed.d));
            }
          } catch {
            // Ignore malformed card.data JSON and fall back to SM-2 seed below.
          }
        }
        if (
          (stability === 0 || difficulty === 0) &&
          (state === "review" || state === "relearning")
        ) {
          const seeded = sm2ToFsrsSeed(
            Math.max(1, scheduledDays),
            factor || 2500,
          );
          if (stability === 0) stability = seeded.stability;
          if (difficulty === 0) difficulty = seeded.difficulty;
        }

        return {
          ankiCardId,
          ankiNoteId,
          ankiDeckId,
          templateOrd,
          state,
          queue,
          dueAt,
          newOrder,
          stability,
          difficulty,
          scheduledDays,
          learningStep: 0,
          reps,
          lapses,
          easeFactor: factor || 2500,
          lastReviewAt,
          flags: flags || undefined,
        };
      });
    }
  } finally {
    db.close();
  }

  // Only import decks that actually contain cards (avoids polluting UI with an empty "Default").
  const usedDeckIds = new Set(cards.map((c) => c.ankiDeckId));
  const usedDecks = decks.filter(
    (d) => usedDeckIds.has(d.ankiDeckId) || d.name !== "Default",
  );
  const usedModelIds = new Set(notes.map((n) => n.ankiModelId));
  const usedNotetypes = notetypes.filter((nt) =>
    usedModelIds.has(nt.ankiModelId),
  );

  onProgress({
    phase: "decks",
    message: `Creating ${usedDecks.length} deck${usedDecks.length === 1 ? "" : "s"} and ${usedNotetypes.length} note type${usedNotetypes.length === 1 ? "" : "s"}…`,
    current: 0,
    total: 1,
  });

  // Namespace imported deck/model IDs deterministically to avoid colliding across collections.
  const deckIdMap = await api.importDecks({ decks: usedDecks });
  const ntIdMap = await api.importNotetypes({ notetypes: usedNotetypes });

  // Parse media manifest (supports both legacy JSON and modern Zstd+Protobuf).
  const mediaZipEntry = zip.file("media");
  const mediaEntries: { zipKey: string; filename: string }[] = [];
  if (mediaZipEntry) {
    const rawMedia = await mediaZipEntry.async("uint8array");
    if (isZstd(rawMedia)) {
      const decoded = decodeMediaEntries(fzstd.decompress(rawMedia));
      decoded.forEach((entry, idx) => {
        const zipKey =
          entry.legacyZipFilename !== undefined
            ? String(entry.legacyZipFilename)
            : String(idx);
        const normalized = entry.name.trim().normalize("NFC");
        if (normalized) mediaEntries.push({ zipKey, filename: normalized });
      });
    } else {
      try {
        const json = JSON.parse(
          new TextDecoder("utf-8").decode(rawMedia),
        ) as Record<string, string>;
        for (const [zipKey, filename] of Object.entries(json)) {
          const normalized = filename.trim().normalize("NFC");
          if (normalized) mediaEntries.push({ zipKey, filename: normalized });
        }
      } catch {
        // Ignore corrupt/empty media manifests rather than aborting card import.
      }
    }
  }

  // Only upload media referenced in imported note fields, CSS, or templates.
  // Match NFC + lowercase so macOS NFD filenames and Windows case differences match.
  const referencedLower = new Set(
    extractReferencedMedia([
      ...notes.flatMap((n) => n.fields),
      ...usedNotetypes.flatMap((nt) => [
        nt.css,
        ...nt.templates.flatMap((t) => [t.qfmt, t.afmt]),
      ]),
    ]).map((name) => name.normalize("NFC").toLowerCase()),
  );
  const toConsider =
    referencedLower.size > 0
      ? mediaEntries.filter((m) =>
          referencedLower.has(m.filename.normalize("NFC").toLowerCase()),
        )
      : mediaEntries;

  let mediaUploaded = 0;
  let mediaSkipped = 0;
  let mediaUnsupported = 0;
  let mediaFailed = 0;

  if (toConsider.length > 0) {
    const existingSet = new Set<string>();
    for (let i = 0; i < toConsider.length; i += 400) {
      const slice = toConsider.slice(i, i + 400).map((m) => m.filename);
      const found = await api.getExistingMediaNames(slice);
      for (const name of found) {
        existingSet.add(name.normalize("NFC").toLowerCase());
      }
    }

    const pending = toConsider.filter((m) => {
      if (existingSet.has(m.filename.normalize("NFC").toLowerCase())) {
        mediaSkipped += 1;
        return false;
      }
      const mime = guessMimeType(m.filename);
      if (!mime) {
        mediaUnsupported += 1;
        return false;
      }
      if (zip.file(m.zipKey) === null) {
        mediaFailed += 1;
        return false;
      }
      return true;
    });

    const CONCURRENCY = 12;
    const URL_BATCH = 25;
    const REGISTER_BATCH = 50;

    const urlPool: string[] = [];
    let urlPoolPromise: Promise<void> | null = null;
    const nextUploadUrl = async (): Promise<string> => {
      while (urlPool.length === 0) {
        if (!urlPoolPromise) {
          urlPoolPromise = api
            .generateMediaUploadUrlsBatch(URL_BATCH)
            .then((urls) => {
              urlPool.push(...urls);
            })
            .finally(() => {
              urlPoolPromise = null;
            });
        }
        await urlPoolPromise;
      }
      return urlPool.pop()!;
    };

    const pendingRegister: {
      filename: string;
      storageId: Id<"_storage">;
      contentType: string;
    }[] = [];
    let flushChain: Promise<void> = Promise.resolve();
    const flushRegistered = (force: boolean): Promise<void> => {
      if (!force && pendingRegister.length < REGISTER_BATCH) {
        return Promise.resolve();
      }
      if (pendingRegister.length === 0) return Promise.resolve();
      const batch = pendingRegister.splice(0, REGISTER_BATCH);
      flushChain = flushChain.then(async () => {
        try {
          const res = await api.registerMediaBatch(batch);
          mediaUploaded += res.registered;
          mediaFailed += res.failed;
        } catch {
          mediaFailed += batch.length;
        }
      });
      return flushChain;
    };

    let nextIdx = 0;
    let done = 0;
    let lastProgressAt = 0;
    const worker = async () => {
      while (nextIdx < pending.length) {
        const myIdx = nextIdx++;
        const item = pending[myIdx];
        try {
          const zFile = zip.file(item.zipKey);
          if (!zFile) {
            mediaFailed += 1;
            continue;
          }
          const mime = guessMimeType(item.filename)!;
          const rawBytes = await zFile.async("uint8array");
          const bytes = maybeDecompressZstd(rawBytes);
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const blob = new Blob([copy], { type: mime });
          if (blob.size > 15 * 1024 * 1024) {
            mediaUnsupported += 1;
            continue;
          }
          const uploadUrl = await nextUploadUrl();
          const res = await fetch(uploadUrl, {
            method: "POST",
            headers: { "Content-Type": mime },
            body: blob,
          });
          if (!res.ok) {
            mediaFailed += 1;
            continue;
          }
          const json = (await res.json()) as { storageId: Id<"_storage"> };
          pendingRegister.push({
            filename: item.filename,
            storageId: json.storageId,
            contentType: mime,
          });
          if (pendingRegister.length >= REGISTER_BATCH) {
            void flushRegistered(false);
          }
        } catch {
          mediaFailed += 1;
        } finally {
          done += 1;
          const now = Date.now();
          if (done === pending.length || now - lastProgressAt > 120) {
            lastProgressAt = now;
            onProgress({
              phase: "media",
              message: `Uploading media (${done}/${pending.length})…`,
              current: done,
              total: pending.length,
            });
          }
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () =>
        worker(),
      ),
    );
    while (pendingRegister.length > 0) {
      await flushRegistered(true);
    }
    await flushChain;
  }

  // Group cards by ankiNoteId so each chunk sends notes together with their cards.
  const cardsByNote = new Map<string, ParsedCard[]>();
  for (const c of cards) {
    const list = cardsByNote.get(c.ankiNoteId) ?? [];
    list.push(c);
    cardsByNote.set(c.ankiNoteId, list);
  }

  const BATCH_SIZE = 250;
  let notesImported = 0;
  let notesSkipped = 0;
  let cardsImported = 0;

  for (let i = 0; i < notes.length; i += BATCH_SIZE) {
    const slice = notes.slice(i, i + BATCH_SIZE);
    const notePayload = slice
      .map((n) => {
        const notetypeId = ntIdMap[n.ankiModelId];
        if (!notetypeId) return null;
        return {
          ankiNoteId: n.ankiNoteId,
          guid: n.guid,
          notetypeId,
          fields: n.fields,
          tags: n.tags,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const cardPayload = slice
      .flatMap((n) => cardsByNote.get(n.ankiNoteId) ?? [])
      .map((c) => {
        const deckId = deckIdMap[c.ankiDeckId];
        if (!deckId) return null;
        return {
          ankiCardId: c.ankiCardId,
          ankiNoteId: c.ankiNoteId,
          deckId,
          templateOrd: c.templateOrd,
          state: c.state,
          queue: c.queue,
          dueAt: c.dueAt,
          newOrder: c.newOrder,
          stability: c.stability,
          difficulty: c.difficulty,
          scheduledDays: c.scheduledDays,
          learningStep: c.learningStep,
          reps: c.reps,
          lapses: c.lapses,
          easeFactor: c.easeFactor,
          lastReviewAt: c.lastReviewAt,
          flags: c.flags,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (notePayload.length > 0) {
      const res = await api.importNoteCardsBatch({
        notes: notePayload,
        cards: cardPayload,
      });
      notesImported += res.notesImported;
      notesSkipped += res.notesSkipped;
      cardsImported += res.cardsImported;
    }

    const done = Math.min(notes.length, i + BATCH_SIZE);
    onProgress({
      phase: "cards",
      message: `Importing notes & cards (${done}/${notes.length})…`,
      current: done,
      total: Math.max(1, notes.length),
    });
  }

  onProgress({
    phase: "done",
    message: "Import complete!",
    current: 1,
    total: 1,
  });

  return {
    format,
    decksImported: Object.keys(deckIdMap).length,
    notetypesImported: Object.keys(ntIdMap).length,
    notesImported,
    notesSkipped,
    cardsImported,
    mediaUploaded,
    mediaSkipped,
    mediaUnsupported,
    mediaFailed,
  };
}
