import JSZip from "jszip";
import initSqlJs from "sql.js";

export interface ExportDeck {
  _id: string;
  name: string;
  description?: string;
  desiredRetention: number;
  learningSteps: string[];
  relearningSteps: string[];
  newPerDay: number;
  reviewsPerDay: number;
  maximumInterval: number;
  buryNewSiblings: boolean;
  buryReviewSiblings: boolean;
  fsrsWeights?: number[];
}

export interface ExportNotetype {
  _id: string;
  name: string;
  isCloze: boolean;
  fields: string[];
  css: string;
  templates: { name: string; qfmt: string; afmt: string; ord: number }[];
}

export interface ExportNote {
  _id: string;
  notetypeId: string;
  guid: string;
  fields: string[];
  tags: string[];
  updatedAt: number;
}

export interface ExportCard {
  _id: string;
  deckId: string;
  noteId: string;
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
  updatedAt: number;
}

export interface ExportRevlog {
  cardId: string;
  rating: number;
  prevState: "new" | "learning" | "review" | "relearning";
  prevScheduledDays: number;
  newScheduledDays: number;
  durationMs: number;
  reviewedAt: number;
}

export interface ExportMediaItem {
  filename: string;
  url: string;
}

export interface ExportBundle {
  decks: ExportDeck[];
  notetypes: ExportNotetype[];
  notes: ExportNote[];
  cards: ExportCard[];
  revlogs: ExportRevlog[];
  media: ExportMediaItem[];
}

function stepToMinutes(step: string): number {
  const m = step
    .trim()
    .toLowerCase()
    .match(/^(\d+(?:\.\d+)?)([mhd])$/);
  if (!m) return 10;
  const n = Number(m[1]);
  if (m[2] === "h") return n * 60;
  if (m[2] === "d") return n * 1440;
  return n;
}

function stateToAnkiType(state: ExportCard["state"]): number {
  if (state === "new") return 0;
  if (state === "learning") return 1;
  if (state === "review") return 2;
  return 3; // relearning
}

function stateToRevlogType(state: ExportCard["state"]): number {
  if (state === "new" || state === "learning") return 0;
  if (state === "review") return 1;
  return 2;
}

/**
 * Compute a deterministic positive integer ID from an arbitrary string
 * (fits comfortably inside JS MAX_SAFE_INTEGER and Anki's millisecond ID range).
 */
function stableNumericId(
  seed: string,
  offsetBase: number,
  index: number,
): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return offsetBase + (h % 1_000_000) * 1000 + index;
}

function simpleChecksum(firstField: string): number {
  // Anki uses first 8 hex chars of SHA-1 as uint32 for duplicate hint; lightweight fallback hash here.
  const stripped = firstField.replace(/<[^>]+>/g, "");
  let h = 5381;
  for (let i = 0; i < stripped.length; i++) {
    h = ((h << 5) + h + stripped.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Build a universally compatible Anki `.apkg` (Schema 11 `collection.anki2` + JSON `media`)
 * containing decks, note types, CSS, templates, notes, cards (with FSRS `data` JSON),
 * review history (`revlog`), and media blobs.
 */
export async function exportToApkg(
  bundle: ExportBundle,
  onProgress?: (label: string) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const assertNotAborted = () => {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
  };
  assertNotAborted();
  onProgress?.("Initializing SQLite database…");
  const SQL = await initSqlJs({
    locateFile: () => "/sql-wasm.wasm",
  });
  const db = new SQL.Database();

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  // Collection creation day aligned to UTC midnight for clean day-offset math.
  const crtSec = Math.floor((nowSec - 365 * 86_400) / 86_400) * 86_400;

  db.run(`
    CREATE TABLE col (
      id integer primary key,
      crt integer not null,
      mod integer not null,
      scm integer not null,
      ver integer not null,
      dty integer not null,
      usn integer not null,
      ls integer not null,
      conf text not null,
      models text not null,
      decks text not null,
      dconf text not null,
      tags text not null
    );
    CREATE TABLE notes (
      id integer primary key,
      guid text not null,
      mid integer not null,
      mod integer not null,
      usn integer not null,
      tags text not null,
      flds text not null,
      sfld text not null,
      csum integer not null,
      flags integer not null,
      data text not null
    );
    CREATE TABLE cards (
      id integer primary key,
      nid integer not null,
      did integer not null,
      ord integer not null,
      mod integer not null,
      usn integer not null,
      type integer not null,
      queue integer not null,
      due integer not null,
      ivl integer not null,
      factor integer not null,
      reps integer not null,
      lapses integer not null,
      left integer not null,
      odue integer not null,
      odid integer not null,
      flags integer not null,
      data text not null
    );
    CREATE TABLE revlog (
      id integer primary key,
      cid integer not null,
      usn integer not null,
      ease integer not null,
      ivl integer not null,
      lastIvl integer not null,
      factor integer not null,
      time integer not null,
      type integer not null
    );
    CREATE TABLE graves (
      usn integer not null,
      oid integer not null,
      type integer not null
    );
  `);

  const deckIdMap = new Map<string, number>();
  const modelIdMap = new Map<string, number>();
  const noteIdMap = new Map<string, number>();
  const cardIdMap = new Map<string, number>();

  const modelsJson: Record<string, unknown> = {};
  bundle.notetypes.forEach((nt, idx) => {
    const mid = stableNumericId(nt._id, 1_700_000_000_000, idx);
    modelIdMap.set(nt._id, mid);
    modelsJson[String(mid)] = {
      id: mid,
      name: nt.name,
      type: nt.isCloze ? 1 : 0,
      mod: nowSec,
      usn: -1,
      sortf: 0,
      did: null,
      tmpls: nt.templates.map((t) => ({
        name: t.name,
        ord: t.ord,
        qfmt: t.qfmt,
        afmt: t.afmt,
        bqfmt: "",
        bafmt: "",
        did: null,
        bfont: "",
        bsize: 0,
      })),
      flds: nt.fields.map((name, ord) => ({
        name,
        ord,
        sticky: false,
        rtl: false,
        font: "Arial",
        size: 20,
        media: [],
      })),
      css: nt.css,
      latexPre:
        "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
      latexPost: "\\end{document}",
      latexsvg: false,
      req: nt.templates.map((t) => [t.ord, "any", [0]]),
    };
  });

  const decksJson: Record<string, unknown> = {
    "1": {
      id: 1,
      mod: nowSec,
      name: "Default",
      usn: 0,
      lrnToday: [0, 0],
      revToday: [0, 0],
      newToday: [0, 0],
      timeToday: [0, 0],
      collapsed: false,
      browserCollapsed: false,
      desc: "",
      dyn: 0,
      conf: 1,
      extendNew: 0,
      extendRev: 0,
    },
  };
  const dconfJson: Record<string, unknown> = {};

  bundle.decks.forEach((d, idx) => {
    const did = stableNumericId(d._id, 1_710_000_000_000, idx);
    deckIdMap.set(d._id, did);
    const confId = idx === 0 ? 1 : did;
    decksJson[String(did)] = {
      id: did,
      mod: nowSec,
      name: d.name,
      usn: -1,
      lrnToday: [0, 0],
      revToday: [0, 0],
      newToday: [0, 0],
      timeToday: [0, 0],
      collapsed: false,
      browserCollapsed: false,
      desc: d.description ?? "",
      dyn: 0,
      conf: confId,
      extendNew: 0,
      extendRev: 0,
    };
    dconfJson[String(confId)] = {
      id: confId,
      mod: nowSec,
      name: d.name,
      usn: -1,
      maxTaken: 60,
      autoplay: true,
      timer: 0,
      replayq: true,
      new: {
        bury: d.buryNewSiblings,
        delays: d.learningSteps.map(stepToMinutes),
        initialFactor: 2500,
        ints: [1, 4, 0],
        order: 1,
        perDay: d.newPerDay,
      },
      rev: {
        bury: d.buryReviewSiblings,
        ease4: 1.3,
        ivlFct: 1,
        maxIvl: d.maximumInterval,
        perDay: d.reviewsPerDay,
        hardFactor: 1.2,
      },
      lapse: {
        delays: d.relearningSteps.map(stepToMinutes),
        leechAction: 1,
        leechFails: 8,
        minInt: 1,
        mult: 0,
      },
      desiredRetention: d.desiredRetention,
      fsrsWeights: d.fsrsWeights ?? [],
    };
  });

  if (!dconfJson["1"]) {
    dconfJson["1"] = {
      id: 1,
      mod: nowSec,
      name: "Default",
      usn: 0,
      maxTaken: 60,
      autoplay: true,
      timer: 0,
      replayq: true,
      new: {
        bury: true,
        delays: [1, 10],
        initialFactor: 2500,
        ints: [1, 4, 0],
        order: 1,
        perDay: 20,
      },
      rev: {
        bury: true,
        ease4: 1.3,
        ivlFct: 1,
        maxIvl: 36500,
        perDay: 200,
        hardFactor: 1.2,
      },
      lapse: {
        delays: [10],
        leechAction: 1,
        leechFails: 8,
        minInt: 1,
        mult: 0,
      },
    };
  }

  const confJson = {
    nextPos: bundle.cards.length + 1,
    estTimes: true,
    activeDecks: [1],
    sortType: "noteFld",
    timeLim: 0,
    sortBackwards: false,
    addToCur: true,
    curDeck: 1,
    newBury: true,
    newSpread: 0,
    dueCounts: true,
    curModel: String(modelIdMap.values().next().value ?? 1),
    collapseTime: 1200,
  };

  db.run("INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, -1, 0, ?, ?, ?, ?, ?)", [
    crtSec,
    nowMs,
    nowMs,
    JSON.stringify(confJson),
    JSON.stringify(modelsJson),
    JSON.stringify(decksJson),
    JSON.stringify(dconfJson),
    "{}",
  ]);

  onProgress?.(
    `Writing ${bundle.notes.length} notes and ${bundle.cards.length} cards…`,
  );

  const insertNote = db.prepare(
    "INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')",
  );
  bundle.notes.forEach((n, idx) => {
    const nid = stableNumericId(n._id, 1_720_000_000_000, idx);
    const mid = modelIdMap.get(n.notetypeId) ?? 1;
    noteIdMap.set(n._id, nid);
    const tagsStr =
      n.tags.length > 0
        ? ` ${n.tags.map((t) => t.replace(/\s+/g, "_")).join(" ")} `
        : "";
    const sfld = n.fields[0] ?? "";
    insertNote.run([
      nid,
      n.guid,
      mid,
      Math.floor((n.updatedAt || nowMs) / 1000),
      tagsStr,
      n.fields.join("\x1f"),
      sfld,
      simpleChecksum(sfld),
    ]);
  });
  insertNote.free();

  const insertCard = db.prepare(
    "INSERT INTO cards VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)",
  );
  bundle.cards.forEach((c, idx) => {
    const cid = stableNumericId(c._id, 1_730_000_000_000, idx);
    const nid = noteIdMap.get(c.noteId);
    const did = deckIdMap.get(c.deckId) ?? 1;
    if (!nid) return;
    cardIdMap.set(c._id, cid);

    const ankiType = stateToAnkiType(c.state);
    let ankiQueue: number;
    let due = c.newOrder || idx + 1;
    let ivl = 0;

    if (c.queue === "suspended") {
      ankiQueue = -1;
    } else if (c.queue === "buried") {
      ankiQueue = -3;
    } else if (c.state === "new") {
      ankiQueue = 0;
      due = c.newOrder || idx + 1;
    } else if (c.state === "learning" || c.state === "relearning") {
      ankiQueue = 1;
      due = Math.floor(c.dueAt / 1000);
      ivl = -Math.max(
        60,
        Math.round((c.dueAt - (c.lastReviewAt ?? nowMs)) / 1000),
      );
    } else {
      ankiQueue = 2;
      due = Math.round((c.dueAt / 1000 - crtSec) / 86_400);
      ivl = Math.max(1, Math.round(c.scheduledDays));
    }

    const fsrsData =
      c.stability > 0 && c.difficulty > 0
        ? JSON.stringify({
            s: Number(c.stability.toFixed(4)),
            d: Number(c.difficulty.toFixed(4)),
            dr:
              bundle.decks.find((d) => d._id === c.deckId)?.desiredRetention ??
              0.9,
          })
        : "";

    insertCard.run([
      cid,
      nid,
      did,
      c.templateOrd,
      Math.floor((c.updatedAt || nowMs) / 1000),
      ankiType,
      ankiQueue,
      due,
      ivl,
      c.easeFactor ?? 2500,
      c.reps,
      c.lapses,
      c.flags ?? 0,
      fsrsData,
    ]);
  });
  insertCard.free();

  // Deduplicate revlog timestamps so primary key `id` is strictly unique.
  const usedRevlogIds = new Set<number>();
  const insertRevlog = db.prepare(
    "INSERT INTO revlog VALUES (?, ?, -1, ?, ?, ?, 2500, ?, ?)",
  );
  for (const r of bundle.revlogs) {
    const cid = cardIdMap.get(r.cardId);
    if (!cid) continue;
    let rid = Math.floor(r.reviewedAt);
    while (usedRevlogIds.has(rid)) rid += 1;
    usedRevlogIds.add(rid);
    insertRevlog.run([
      rid,
      cid,
      r.rating,
      Math.round(r.newScheduledDays),
      Math.round(r.prevScheduledDays),
      Math.round(r.durationMs),
      stateToRevlogType(r.prevState),
    ]);
  }
  insertRevlog.free();

  const dbBytes = db.export();
  db.close();

  const zip = new JSZip();
  zip.file("collection.anki2", dbBytes);

  const mediaMap: Record<string, string> = {};
  if (bundle.media.length > 0) {
    for (let i = 0; i < bundle.media.length; i++) {
      assertNotAborted();
      const m = bundle.media[i];
      onProgress?.(
        `Packing media ${i + 1}/${bundle.media.length}: ${m.filename}`,
      );
      try {
        const res = await fetch(m.url, { signal });
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        assertNotAborted();
        zip.file(String(i), new Uint8Array(buf));
        mediaMap[String(i)] = m.filename;
      } catch (err) {
        if (
          signal?.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          throw new DOMException("Export cancelled", "AbortError");
        }
        // Skip unreachable media rather than aborting the deck backup.
      }
    }
  }
  zip.file("media", JSON.stringify(mediaMap));

  assertNotAborted();
  onProgress?.("Compressing .apkg archive…");
  const blob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  assertNotAborted();
  return blob;
}
