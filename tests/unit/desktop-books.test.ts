import { describe, expect, it } from "vitest";
import {
  formatBookSizeMb,
  formatWatchFolderLabel,
  getBookMimeType,
  localBookPayloadToFile,
} from "../../web/src/lib/desktopBooks";
import { providerBadgeLabel } from "../../web/src/lib/tts/cloudTts";

describe("desktopBooks helpers", () => {
  it("maps book file extensions to appropriate MIME types", () => {
    expect(getBookMimeType("epub")).toBe("application/epub+zip");
    expect(getBookMimeType(".EPUB")).toBe("application/epub+zip");
    expect(getBookMimeType("txt")).toBe("text/plain;charset=utf-8");
    expect(getBookMimeType("md")).toBe("text/markdown;charset=utf-8");
    expect(getBookMimeType("markdown")).toBe("text/markdown;charset=utf-8");
    expect(getBookMimeType("unknown")).toBe("application/octet-stream");
  });

  it("converts base64 local book payloads into File instances", async () => {
    const content = "Chapter 1\nHello Marginalia!";
    const payload = {
      path: "C:\\Books\\Sample.txt",
      fileName: "Sample.txt",
      extension: "txt",
      sizeBytes: content.length,
      base64: btoa(content),
    };
    const file = localBookPayloadToFile(payload);
    expect(file.name).toBe("Sample.txt");
    expect(file.type).toBe("text/plain;charset=utf-8");
    expect(await file.text()).toBe(content);
  });

  it("formats long Windows watch folder paths concisely", () => {
    expect(formatWatchFolderLabel(null)).toBe("");
    expect(formatWatchFolderLabel("C:\\Books")).toBe("C:\\Books");
    expect(formatWatchFolderLabel("C:\\Users\\Reader\\Documents\\Books")).toBe(
      "…\\Documents\\Books",
    );
    expect(formatWatchFolderLabel("C:/Users/Reader/Downloads/MyBooks/")).toBe(
      "…\\Downloads\\MyBooks",
    );
  });

  it("formats book sizes in KB and MB", () => {
    expect(formatBookSizeMb(0)).toBe("0 KB");
    expect(formatBookSizeMb(512)).toBe("1 KB");
    expect(formatBookSizeMb(1024 * 250)).toBe("250 KB");
    expect(formatBookSizeMb(1024 * 1024 * 3.4)).toBe("3.4 MB");
  });

  it("formats provider badge labels", () => {
    expect(providerBadgeLabel("google")).toBe("Chirp 3");
    expect(providerBadgeLabel("azure")).toBe("Azure");
    expect(providerBadgeLabel("kokoro")).toBe("Kokoro");
  });
});
