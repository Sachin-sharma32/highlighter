import DOMPurify from "dompurify";

export interface TemplateRenderContext {
  fields: Record<string, string>;
  /** Ordered field values (used as fallback or for metadata). */
  fieldValues: string[];
  fieldNames: string[];
  deckName: string;
  cardName: string;
  tags: string[];
  isCloze: boolean;
  /** 0-based template ordinal (for cloze: c1 -> ord 0, c2 -> ord 1). */
  templateOrd: number;
  /** Map of media filename -> resolved signed URL (Convex File Storage). */
  mediaUrls?: Record<string, string>;
  /** Previously rendered front HTML, substituted for {{FrontSide}}. */
  frontSide?: string;
  /** User's typed answer for {{type:Field}} comparison on the back side. */
  typedAnswer?: string;
}

export interface RenderedCardSide {
  html: string;
  sounds: string[];
  typeField: { fieldName: string; expected: string } | null;
  /** All media filenames referenced (both images and audio) for URL lookup. */
  referencedMedia: string[];
}

const SOUND_TAG_RE = /\[sound:([^\]]+)\]/gi;
const IMG_SRC_RE =
  /<img\b([^>]*?)\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>/gi;
const AUDIO_OR_SOURCE_SRC_RE =
  /<(audio|source)\b([^>]*?)\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>/gi;
const CSS_URL_RE = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^"')]+))\s*\)/gi;
const CLOZE_RE = /\{\{c(\d+)::([\s\S]*?)(?:::(.*?))?\}\}/gi;

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function normalizeMediaKey(raw: string): string {
  return decodeSafe(decodeHtmlEntities(raw)).trim().normalize("NFC");
}

function lookupMediaUrl(
  mediaUrls: Record<string, string>,
  rawSrc: string,
): string | undefined {
  const key = normalizeMediaKey(rawSrc);
  if (mediaUrls[key]) return mediaUrls[key];
  if (mediaUrls[rawSrc]) return mediaUrls[rawSrc];
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(mediaUrls)) {
    if (k.normalize("NFC").toLowerCase() === lower) return v;
  }
  return undefined;
}

function isRelativeMediaRef(src: string): boolean {
  return Boolean(src) && !/^(?:https?:|data:|blob:|\/|#)/i.test(src);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function stripHtml(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\[sound:[^\]]+\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function getSubdeck(deckName: string): string {
  const parts = deckName.split("::");
  return parts[parts.length - 1] ?? deckName;
}

/**
 * Extract all image and sound filenames referenced inside raw Anki field HTML,
 * template markup, or deck CSS (supports `[sound:...]`, `<img src>`,
 * `<audio src>`, `<source src>`, and CSS `url(...)`).
 * Normalizes Unicode to NFC so macOS NFD filenames (e.g. German ä, ö, ü) match cleanly.
 */
export function extractReferencedMedia(texts: string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;

    SOUND_TAG_RE.lastIndex = 0;
    let sm: RegExpExecArray | null;
    while ((sm = SOUND_TAG_RE.exec(text)) !== null) {
      const name = normalizeMediaKey(sm[1] ?? "");
      if (name) found.add(name);
    }

    IMG_SRC_RE.lastIndex = 0;
    let im: RegExpExecArray | null;
    while ((im = IMG_SRC_RE.exec(text)) !== null) {
      const src = (im[2] ?? im[3] ?? im[4] ?? "").trim();
      if (isRelativeMediaRef(src)) found.add(normalizeMediaKey(src));
    }

    AUDIO_OR_SOURCE_SRC_RE.lastIndex = 0;
    let am: RegExpExecArray | null;
    while ((am = AUDIO_OR_SOURCE_SRC_RE.exec(text)) !== null) {
      const src = (am[3] ?? am[4] ?? am[5] ?? "").trim();
      if (isRelativeMediaRef(src)) found.add(normalizeMediaKey(src));
    }

    CSS_URL_RE.lastIndex = 0;
    let cm: RegExpExecArray | null;
    while ((cm = CSS_URL_RE.exec(text)) !== null) {
      const src = (cm[1] ?? cm[2] ?? cm[3] ?? "").trim();
      if (isRelativeMediaRef(src)) found.add(normalizeMediaKey(src));
    }
  }
  return Array.from(found);
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Lookup a field value case-insensitively (matching Anki's template rules).
 */
function lookupField(
  fields: Record<string, string>,
  specials: Record<string, string>,
  name: string,
): string {
  const trimmed = name.trim();
  if (trimmed in specials) return specials[trimmed];
  if (trimmed in fields) return fields[trimmed];
  const lower = trimmed.toLowerCase();
  for (const key of Object.keys(fields)) {
    if (key.toLowerCase() === lower) return fields[key];
  }
  return "";
}

/**
 * Evaluate Anki's conditional blocks (`{{#Field}}...{{/Field}}` and
 * `{{^Field}}...{{/Field}}`) from innermost to outermost so nesting works.
 */
function processConditionals(
  template: string,
  fields: Record<string, string>,
  specials: Record<string, string>,
  templateOrd: number,
  isCloze: boolean,
): string {
  // Handle nested blocks iteratively from the innermost matching pair.
  const condRe =
    /\{\{([#^])([^{}]+?)\}\}((?:(?!\{\{[#^/][^{}]+?\}\})[\s\S])*?)\{\{\/\2\}\}/g;
  let current = template;
  for (let pass = 0; pass < 16; pass++) {
    let changed = false;
    current = current.replace(
      condRe,
      (_match, sigil: string, rawKey: string, inner: string) => {
        changed = true;
        const key = rawKey.trim();
        let rawVal = lookupField(fields, specials, key);
        // For cloze conditional e.g. {{#c1}}, check whether active cloze matches.
        if (isCloze && /^c\d+$/i.test(key)) {
          const targetOrd = Number(key.slice(1)) - 1;
          rawVal = targetOrd === templateOrd ? "1" : "";
        }
        const stripped = stripHtml(rawVal);
        const hasMedia = /<img\b|\[sound:/i.test(rawVal);
        const truthy = stripped.length > 0 || hasMedia;
        const shouldRender = sigil === "#" ? truthy : !truthy;
        return shouldRender ? inner : "";
      },
    );
    if (!changed) break;
  }
  return current;
}

function renderCloze(
  rawHtml: string,
  activeClozeNum: number,
  side: "front" | "back",
): string {
  CLOZE_RE.lastIndex = 0;
  return rawHtml.replace(
    CLOZE_RE,
    (_match, numStr: string, answer: string, hint?: string) => {
      const n = Number(numStr);
      if (n !== activeClozeNum) {
        // Inactive cloze deletions render as their plain answer text.
        return answer;
      }
      if (side === "front") {
        const label =
          hint && hint.trim() ? `[${escapeHtml(hint.trim())}]` : "[...]";
        return `<span class="cloze" data-ordinal="${n}">${label}</span>`;
      }
      return `<span class="cloze" data-ordinal="${n}">${answer}</span>`;
    },
  );
}

/**
 * Character-level LCS diff matching Anki's `{{type:Field}}` comparison view.
 */
export function buildTypeAnswerDiffHtml(
  typed: string,
  expectedRaw: string,
): string {
  const expected = stripHtml(expectedRaw);
  const actual = typed.trim();
  if (actual === expected) {
    return `<div class="type-diff"><span class="typeGood">${escapeHtml(expected)}</span></div>`;
  }

  // Bounded DP diff (fallback cleanly if string is very long).
  const a = Array.from(actual);
  const b = Array.from(expected);
  if (a.length * b.length > 16000) {
    return `<div class="type-diff"><div class="typeBad">${escapeHtml(actual || "(blank)")}</div><div class="typeMissed">${escapeHtml(expected)}</div></div>`;
  }

  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  const top: string[] = [];
  const bottom: string[] = [];
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      const ch = escapeHtml(a[i]);
      top.push(`<span class="typeGood">${ch}</span>`);
      bottom.push(`<span class="typeGood">${ch}</span>`);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      top.push(`<span class="typeBad">${escapeHtml(a[i])}</span>`);
      i++;
    } else {
      top.push(`<span class="typeMissed">-</span>`);
      bottom.push(`<span class="typeMissed">${escapeHtml(b[j])}</span>`);
      j++;
    }
  }
  while (i < m) {
    top.push(`<span class="typeBad">${escapeHtml(a[i])}</span>`);
    i++;
  }
  while (j < n) {
    top.push(`<span class="typeMissed">-</span>`);
    bottom.push(`<span class="typeMissed">${escapeHtml(b[j])}</span>`);
    j++;
  }

  return `<div class="type-diff"><div class="type-row">${top.join("")}</div><div class="type-arrow">↓</div><div class="type-row">${bottom.join("")}</div></div>`;
}

function rewriteImagesAndSounds(
  html: string,
  mediaUrls: Record<string, string>,
  soundsOut: string[],
  referencedOut: Set<string>,
): string {
  // Extract [sound:filename] tags and remove them from rendered HTML (player renders controls).
  SOUND_TAG_RE.lastIndex = 0;
  let result = html.replace(SOUND_TAG_RE, (_m, rawName: string) => {
    const name = normalizeMediaKey(rawName);
    if (name) {
      referencedOut.add(name);
      soundsOut.push(name);
    }
    return "";
  });

  // Rewrite relative <img src="file.png"> to Convex File Storage signed URLs.
  IMG_SRC_RE.lastIndex = 0;
  result = result.replace(
    IMG_SRC_RE,
    (
      match,
      before: string,
      dQuoted?: string,
      sQuoted?: string,
      unquoted?: string,
      after?: string,
    ) => {
      const src = (dQuoted ?? sQuoted ?? unquoted ?? "").trim();
      if (!isRelativeMediaRef(src)) return match;
      const key = normalizeMediaKey(src);
      referencedOut.add(key);
      const resolved = lookupMediaUrl(mediaUrls, src);
      if (!resolved) {
        return `<span class="marginalia-missing-media" title="${escapeHtml(key)}">[image: ${escapeHtml(key)}]</span>`;
      }
      return `<img${before}src="${escapeHtml(resolved)}"${after ?? ""}>`;
    },
  );

  // Rewrite relative <audio src="..."> and <source src="..."> to Convex signed URLs.
  AUDIO_OR_SOURCE_SRC_RE.lastIndex = 0;
  result = result.replace(
    AUDIO_OR_SOURCE_SRC_RE,
    (
      match,
      tag: string,
      before: string,
      dQuoted?: string,
      sQuoted?: string,
      unquoted?: string,
      after?: string,
    ) => {
      const src = (dQuoted ?? sQuoted ?? unquoted ?? "").trim();
      if (!isRelativeMediaRef(src)) return match;
      const key = normalizeMediaKey(src);
      referencedOut.add(key);
      const resolved = lookupMediaUrl(mediaUrls, src);
      if (!resolved) return match;
      return `<${tag}${before}src="${escapeHtml(resolved)}"${after ?? ""}>`;
    },
  );

  return result;
}

/**
 * Rewrite relative `url(...)` references inside deck CSS to Convex signed URLs.
 */
export function rewriteCssMediaUrls(
  css: string,
  mediaUrls: Record<string, string>,
): string {
  if (!css) return "";
  CSS_URL_RE.lastIndex = 0;
  return css.replace(
    CSS_URL_RE,
    (match, dQuoted?: string, sQuoted?: string, unquoted?: string) => {
      const src = (dQuoted ?? sQuoted ?? unquoted ?? "").trim();
      if (!isRelativeMediaRef(src)) return match;
      const resolved = lookupMediaUrl(mediaUrls, src);
      if (!resolved) return match;
      return `url("${resolved.replace(/"/g, "%22")}")`;
    },
  );
}

/**
 * Sanitize Anki card HTML using DOMPurify while preserving safe rich markup,
 * tables, audio/image elements, inline styles, `<details>`, and ruby/furigana.
 */
function sanitizeCardHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      "script",
      "iframe",
      "object",
      "embed",
      "form",
      "meta",
      "link",
      "base",
      "svg",
      "math",
    ],
    FORBID_ATTR: ["srcdoc"],
    ADD_ATTR: ["data-ordinal", "data-hint-toggle", "open", "controls"],
    ALLOW_DATA_ATTR: true,
    ALLOWED_URI_REGEXP:
      /^(?:(?:https?|blob):|data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
  });
}

/**
 * Scope deck CSS minimally (keeps original `.card`, `.nightMode`, custom classes)
 * and strip `@import` / external `url(javascript:)` hazards.
 */
export function sanitizeDeckCss(css: string): string {
  if (!css) return "";
  return css
    .replace(/@import\b[^;]*;/gi, "")
    .replace(/expression\s*\(/gi, "/* blocked */(")
    .replace(/url\s*\(\s*['"]?\s*javascript:[^)]*\)/gi, "none")
    .replace(/<\/style/gi, "");
}

export function renderAnkiSide(
  template: string,
  side: "front" | "back",
  ctx: TemplateRenderContext,
): RenderedCardSide {
  const specials: Record<string, string> = {
    Deck: ctx.deckName,
    Subdeck: getSubdeck(ctx.deckName),
    Card: ctx.cardName,
    Type: ctx.isCloze ? "Cloze" : "Basic",
    Tags: ctx.tags.join(" "),
  };

  let typeField: { fieldName: string; expected: string } | null = null;
  const sounds: string[] = [];
  const referenced = new Set<string>();
  const activeClozeNum = ctx.templateOrd + 1;
  const mediaUrls = ctx.mediaUrls ?? {};

  // Step 1: evaluate conditionals {{#Field}}...{{/Field}} / {{^Field}}...{{/Field}}.
  let html = processConditionals(
    template,
    ctx.fields,
    specials,
    ctx.templateOrd,
    ctx.isCloze,
  );

  // Step 2: replace {{FrontSide}} on the back side (preserving sounds already rendered separately).
  if (side === "back" && ctx.frontSide !== undefined) {
    html = html.replace(/\{\{\s*FrontSide\s*\}\}/gi, ctx.frontSide);
  } else {
    html = html.replace(/\{\{\s*FrontSide\s*\}\}/gi, "");
  }

  // Step 3: substitute field tags and filters (`cloze:`, `text:`, `type:`, `hint:`, `furigana:`, `kana:`, `kanji:`).
  html = html.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, rawExpr: string) => {
    const expr = rawExpr.trim();
    // Handle chained filters right-to-left (e.g. `type:cloze:Text` or `hint:Back`).
    const parts = expr.split(":");
    const fieldName = parts.pop()!.trim();
    const filters = parts.map((f) => f.trim().toLowerCase());

    if (fieldName.toLowerCase() === "frontside") {
      return ctx.frontSide ?? "";
    }

    let val = lookupField(ctx.fields, specials, fieldName);

    // Handle `cloze:` filter
    if (filters.includes("cloze")) {
      val = renderCloze(val, activeClozeNum, side);
    }

    // Handle Japanese furigana/kanji/kana bracket syntax (`漢字[かんじ]`).
    if (filters.includes("furigana")) {
      val = val.replace(
        /([\p{Script=Han}々]+)\[([^\]]+)\]/gu,
        "<ruby>$1<rt>$2</rt></ruby>",
      );
    } else if (filters.includes("kanji")) {
      val = val.replace(/([\p{Script=Han}々]+)\[[^\]]+\]/gu, "$1");
    } else if (filters.includes("kana")) {
      val = val.replace(/[\p{Script=Han}々]+\[([^\]]+)\]/gu, "$1");
    }

    // Handle `type:` filter
    if (filters.includes("type")) {
      const expected = stripHtml(val);
      typeField = { fieldName, expected };
      if (side === "front") {
        // The interactive <input> is rendered by AnkiCardFrame outside Shadow DOM.
        return `<span class="marginalia-type-placeholder" data-field="${escapeHtml(fieldName)}"></span>`;
      }
      return buildTypeAnswerDiffHtml(ctx.typedAnswer ?? "", val);
    }

    // Handle `text:` filter
    if (filters.includes("text")) {
      return escapeHtml(stripHtml(val));
    }

    // Handle `hint:` filter as native interactive <details>
    if (filters.includes("hint")) {
      if (!stripHtml(val) && !/<img\b|\[sound:/i.test(val)) return "";
      return `<details class="marginalia-hint"><summary>Show ${escapeHtml(fieldName)}</summary><div>${val}</div></details>`;
    }

    return val;
  });

  // Step 4: rewrite media (images -> Convex URLs, sounds -> audio player list).
  html = rewriteImagesAndSounds(html, mediaUrls, sounds, referenced);

  // Step 5: sanitize via DOMPurify.
  const sanitized = sanitizeCardHtml(html);

  return {
    html: sanitized,
    sounds: Array.from(new Set(sounds)),
    typeField,
    referencedMedia: Array.from(referenced),
  };
}

/**
 * Convenience helper to render both Front and Back sides of a card together.
 */
export function renderAnkiCard(
  qfmt: string,
  afmt: string,
  ctx: TemplateRenderContext,
): {
  front: RenderedCardSide;
  back: RenderedCardSide;
  referencedMedia: string[];
} {
  // Build raw front HTML (before sound stripping) only if we want sounds on back?
  // In Anki, {{FrontSide}} replays the front visually, while answer audio doesn't need duplicate controls.
  const front = renderAnkiSide(qfmt, "front", ctx);
  const back = renderAnkiSide(afmt, "back", {
    ...ctx,
    frontSide: front.html,
  });
  const allMedia = Array.from(
    new Set([...front.referencedMedia, ...back.referencedMedia]),
  );
  return { front, back, referencedMedia: allMedia };
}
