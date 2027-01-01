import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { parseBookFile } from "../../web/src/lib/bookParser";
import { decodeMediaEntries } from "../../web/src/lib/anki/protobuf";
import {
  applyShapesToWhiteboard,
  summarizeWhiteboard,
} from "../../convex/whiteboardBuilder";

function encodeVarint(value: number): number[] {
  const bytes: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return bytes;
}

function encodeLengthDelimited(
  fieldNum: number,
  payload: Uint8Array,
): Uint8Array {
  const tag = encodeVarint((fieldNum << 3) | 2);
  const len = encodeVarint(payload.length);
  const out = new Uint8Array(tag.length + len.length + payload.length);
  out.set(tag, 0);
  out.set(len, tag.length);
  out.set(payload, tag.length + len.length);
  return out;
}

function encodeVarintField(fieldNum: number, value: number): Uint8Array {
  const tag = encodeVarint((fieldNum << 3) | 0);
  const val = encodeVarint(value);
  const out = new Uint8Array(tag.length + val.length);
  out.set(tag, 0);
  out.set(val, tag.length);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

describe("Binary EPUB importer (web/src/lib/bookParser)", () => {
  it("parses a real binary .epub ZIP with spine order, metadata, HTML entities, and XSS stripping", async () => {
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip");
    zip.file(
      "META-INF/container.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    );
    zip.file(
      "OEBPS/content.opf",
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Marginalia Test EPUB</dc:title>
    <dc:creator>Ada Lovelace</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`,
    );
    zip.file(
      "OEBPS/ch1.xhtml",
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>First</title></head><body>
        <h1>Chapter 1: Foundations</h1>
        <p>Notes &mdash; it&rsquo;s essential to read actively.</p>
      </body></html>`,
    );
    zip.file(
      "OEBPS/ch2.xhtml",
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Second</title></head><body>
        <h1>Chapter 2: Safety</h1>
        <p>Clean prose here.</p>
        <script>alert("xss")</script>
        <iframe src="https://evil.example"></iframe>
      </body></html>`,
    );

    const epubBuffer = await zip.generateAsync({ type: "arraybuffer" });
    const epubFile = new File([epubBuffer], "test-book.epub", {
      type: "application/epub+zip",
    });
    // Polyfill File.prototype.arrayBuffer in jsdom if needed
    if (typeof epubFile.arrayBuffer !== "function") {
      Object.defineProperty(epubFile, "arrayBuffer", {
        value: async () => epubBuffer,
      });
    }

    const parsed = await parseBookFile(epubFile);
    expect(parsed.format).toBe("epub");
    expect(parsed.title).toBe("Marginalia Test EPUB");
    expect(parsed.author).toBe("Ada Lovelace");
    expect(parsed.chapters.length).toBe(2);
    expect(parsed.chapters[0]?.plainText).toContain(
      "essential to read actively",
    );
    expect(parsed.chapters[1]?.html).not.toContain("<script>");
    expect(parsed.chapters[1]?.html).not.toContain("<iframe");
    expect(parsed.chapters[1]?.plainText).toContain("Clean prose here.");
  });
});

describe("Anki Schema 18 Protobuf decoder (web/src/lib/anki/protobuf)", () => {
  it("decodes MediaEntries wire payloads cleanly", () => {
    const enc = new TextEncoder();
    const entry1 = concatBytes([
      encodeLengthDelimited(1, enc.encode("audio_1.mp3")),
      encodeVarintField(2, 4096),
      encodeVarintField(4, 0),
    ]);
    const entry2 = concatBytes([
      encodeLengthDelimited(1, enc.encode("diagram.png")),
      encodeVarintField(2, 12345),
      encodeVarintField(4, 1),
    ]);
    const manifest = concatBytes([
      encodeLengthDelimited(1, entry1),
      encodeLengthDelimited(1, entry2),
    ]);

    const decoded = decodeMediaEntries(manifest);
    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toMatchObject({ name: "audio_1.mp3", size: 4096 });
    expect(decoded[1]).toMatchObject({ name: "diagram.png", size: 12345 });
  });
});

describe("Excalidraw whiteboard builder (convex/whiteboardBuilder)", () => {
  it("builds bound shapes, arrows, labels, and summarizes bounds cleanly", () => {
    const built = applyShapesToWhiteboard("", [
      {
        id: "a",
        type: "rectangle",
        x: 10,
        y: 20,
        width: 140,
        height: 60,
        label: "Start",
      },
      {
        id: "b",
        type: "ellipse",
        x: 260,
        y: 20,
        width: 140,
        height: 60,
        label: "Finish",
      },
      { type: "arrow", fromId: "a", toId: "b", label: "next" },
    ]);
    expect(built.createdIds).toHaveLength(3);
    expect(built.totalElements).toBeGreaterThanOrEqual(5);

    const summary = summarizeWhiteboard(built.serialized);
    expect(summary.bounds).not.toBeNull();
    expect(
      summary.elements.some((e) => e.id === "a" && e.label === "Start"),
    ).toBe(true);
    expect(
      summary.elements.some((e) => e.id === "b" && e.label === "Finish"),
    ).toBe(true);
  });
});
