/**
 * Minimal zero-dependency Protocol Buffers wire-format reader tailored for
 * Anki Schema 18 (`collection.anki21b`) BLOB columns and `media` manifest:
 * - `anki.import_export.MediaEntries` / `MediaEntry`
 * - `anki.notetypes.Notetype.Config` / `Template.Config`
 * - `anki.decks.Deck.KindContainer` / `Deck.Normal`
 * - `anki.deck_config.DeckConfig.Config`
 *
 * Field numbers verified directly against `ankitects/anki` `proto/anki/*.proto`.
 */

const textDecoder = new TextDecoder("utf-8");

interface WireField {
  fieldNumber: number;
  wireType: number;
  varint?: bigint;
  bytes?: Uint8Array;
  fixed32?: DataView;
  fixed64?: DataView;
}

function readVarint(
  buf: Uint8Array,
  pos: number,
): { value: bigint; next: number } {
  let result = 0n;
  let shift = 0n;
  let p = pos;
  while (p < buf.length) {
    const byte = buf[p++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: result, next: p };
    shift += 7n;
    if (shift > 70n) throw new Error("Protobuf varint overflow");
  }
  throw new Error("Truncated protobuf varint");
}

function parseFields(buf: Uint8Array): WireField[] {
  const fields: WireField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const { value: tag, next } = readVarint(buf, pos);
    pos = next;
    const fieldNumber = Number(tag >> 3n);
    const wireType = Number(tag & 0x7n);
    if (fieldNumber <= 0) break;

    if (wireType === 0) {
      const v = readVarint(buf, pos);
      pos = v.next;
      fields.push({ fieldNumber, wireType, varint: v.value });
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) break;
      const view = new DataView(buf.buffer, buf.byteOffset + pos, 8);
      pos += 8;
      fields.push({ fieldNumber, wireType, fixed64: view });
    } else if (wireType === 2) {
      const len = readVarint(buf, pos);
      pos = len.next;
      const size = Number(len.value);
      if (size < 0 || pos + size > buf.length) break;
      fields.push({
        fieldNumber,
        wireType,
        bytes: buf.subarray(pos, pos + size),
      });
      pos += size;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) break;
      const view = new DataView(buf.buffer, buf.byteOffset + pos, 4);
      pos += 4;
      fields.push({ fieldNumber, wireType, fixed32: view });
    } else {
      // Unsupported deprecated group wire types (3, 4) — abort safely.
      break;
    }
  }
  return fields;
}

function readPackedFloats(field: WireField): number[] {
  if (field.wireType === 5 && field.fixed32) {
    return [field.fixed32.getFloat32(0, true)];
  }
  if (field.wireType === 2 && field.bytes) {
    const out: number[] = [];
    const view = new DataView(
      field.bytes.buffer,
      field.bytes.byteOffset,
      field.bytes.byteLength,
    );
    for (let off = 0; off + 4 <= view.byteLength; off += 4) {
      out.push(view.getFloat32(off, true));
    }
    return out;
  }
  return [];
}

function asString(bytes?: Uint8Array): string {
  return bytes ? textDecoder.decode(bytes) : "";
}

export interface DecodedMediaEntry {
  name: string;
  size: number;
  legacyZipFilename?: number;
}

/** Decode `anki.import_export.MediaEntries`. */
export function decodeMediaEntries(buf: Uint8Array): DecodedMediaEntry[] {
  const entries: DecodedMediaEntry[] = [];
  for (const field of parseFields(buf)) {
    if (field.fieldNumber === 1 && field.bytes) {
      let name = "";
      let size = 0;
      let legacyZipFilename: number | undefined;
      for (const sub of parseFields(field.bytes)) {
        if (sub.fieldNumber === 1 && sub.bytes) name = asString(sub.bytes);
        else if (sub.fieldNumber === 2 && sub.varint !== undefined) {
          size = Number(sub.varint);
        } else if (sub.fieldNumber === 255 && sub.varint !== undefined) {
          legacyZipFilename = Number(sub.varint);
        }
      }
      if (name) entries.push({ name, size, legacyZipFilename });
    }
  }
  return entries;
}

/** Decode `anki.notetypes.Notetype.Config` (`kind=1`, `css=3`). */
export function decodeNotetypeConfig(buf: Uint8Array): {
  isCloze: boolean;
  css: string;
} {
  let isCloze = false;
  let css = "";
  for (const f of parseFields(buf)) {
    if (f.fieldNumber === 1 && f.varint !== undefined) {
      isCloze = Number(f.varint) === 1;
    } else if (f.fieldNumber === 3 && f.bytes) {
      css = asString(f.bytes);
    }
  }
  return { isCloze, css };
}

/** Decode `anki.notetypes.Notetype.Template.Config` (`q_format=1`, `a_format=2`). */
export function decodeTemplateConfig(buf: Uint8Array): {
  qfmt: string;
  afmt: string;
} {
  let qfmt = "";
  let afmt = "";
  for (const f of parseFields(buf)) {
    if (f.fieldNumber === 1 && f.bytes) qfmt = asString(f.bytes);
    else if (f.fieldNumber === 2 && f.bytes) afmt = asString(f.bytes);
  }
  return { qfmt, afmt };
}

/** Decode `anki.decks.Deck.KindContainer` (`normal=1` -> `config_id=1`, `description=4`). */
export function decodeDeckKind(buf: Uint8Array): {
  configId?: string;
  description?: string;
  newLimit?: number;
  reviewLimit?: number;
  desiredRetention?: number;
} {
  for (const f of parseFields(buf)) {
    if (f.fieldNumber === 1 && f.bytes) {
      let configId: string | undefined;
      let description: string | undefined;
      let newLimit: number | undefined;
      let reviewLimit: number | undefined;
      let desiredRetention: number | undefined;
      for (const sub of parseFields(f.bytes)) {
        if (sub.fieldNumber === 1 && sub.varint !== undefined) {
          configId = sub.varint.toString();
        } else if (sub.fieldNumber === 4 && sub.bytes) {
          description = asString(sub.bytes);
        } else if (sub.fieldNumber === 6 && sub.varint !== undefined) {
          reviewLimit = Number(sub.varint);
        } else if (sub.fieldNumber === 7 && sub.varint !== undefined) {
          newLimit = Number(sub.varint);
        } else if (sub.fieldNumber === 10 && sub.fixed32) {
          desiredRetention = sub.fixed32.getFloat32(0, true);
        }
      }
      return {
        configId,
        description,
        newLimit,
        reviewLimit,
        desiredRetention,
      };
    }
  }
  return {};
}

export interface DecodedDeckConfig {
  learnSteps: number[]; // minutes
  relearnSteps: number[]; // minutes
  fsrsParams6: number[];
  newPerDay?: number;
  reviewsPerDay?: number;
  maximumInterval?: number;
  buryNew?: boolean;
  buryReviews?: boolean;
  desiredRetention?: number;
}

/** Decode `anki.deck_config.DeckConfig.Config`. */
export function decodeDeckConfig(buf: Uint8Array): DecodedDeckConfig {
  const learnSteps: number[] = [];
  const relearnSteps: number[] = [];
  const fsrsParams6: number[] = [];
  let newPerDay: number | undefined;
  let reviewsPerDay: number | undefined;
  let maximumInterval: number | undefined;
  let buryNew: boolean | undefined;
  let buryReviews: boolean | undefined;
  let desiredRetention: number | undefined;

  for (const f of parseFields(buf)) {
    switch (f.fieldNumber) {
      case 1:
        learnSteps.push(...readPackedFloats(f));
        break;
      case 2:
        relearnSteps.push(...readPackedFloats(f));
        break;
      case 6:
        fsrsParams6.push(...readPackedFloats(f));
        break;
      case 9:
        if (f.varint !== undefined) newPerDay = Number(f.varint);
        break;
      case 10:
        if (f.varint !== undefined) reviewsPerDay = Number(f.varint);
        break;
      case 16:
        if (f.varint !== undefined) maximumInterval = Number(f.varint);
        break;
      case 27:
        if (f.varint !== undefined) buryNew = f.varint !== 0n;
        break;
      case 28:
        if (f.varint !== undefined) buryReviews = f.varint !== 0n;
        break;
      case 37:
        if (f.fixed32) {
          const val = f.fixed32.getFloat32(0, true);
          if (Number.isFinite(val) && val >= 0.7 && val <= 0.99) {
            desiredRetention = val;
          }
        }
        break;
    }
  }

  return {
    learnSteps,
    relearnSteps,
    fsrsParams6,
    newPerDay,
    reviewsPerDay,
    maximumInterval,
    buryNew,
    buryReviews,
    desiredRetention,
  };
}
