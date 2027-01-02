import { describe, expect, it } from "vitest";
import {
  isMobileDetailPath,
  isMobileLibrarySubroute,
  MOBILE_TAB_PATHS,
  resolveMobileTab,
} from "../../web/src/lib/mobileNav";

describe("mobileNav — iOS 5-tab routing & tab bar visibility", () => {
  it("maps every Marginalia route to the right primary iOS tab", () => {
    expect(resolveMobileTab("/")).toBe("notes");
    expect(resolveMobileTab("/notes")).toBe("notes");
    expect(resolveMobileTab("/notes/note_123")).toBe("notes");

    expect(resolveMobileTab("/library")).toBe("library");
    expect(resolveMobileTab("/inbox")).toBe("library");
    expect(resolveMobileTab("/inbox/hl_1")).toBe("library");
    expect(resolveMobileTab("/highlights")).toBe("library");
    expect(resolveMobileTab("/highlights/hl_1")).toBe("library");
    expect(resolveMobileTab("/with-notes")).toBe("library");
    expect(resolveMobileTab("/collections/col_1")).toBe("library");
    expect(resolveMobileTab("/collections/col_1/notes/n_1")).toBe("library");
    expect(resolveMobileTab("/tags/design")).toBe("library");
    expect(resolveMobileTab("/domains/example.com")).toBe("library");
    expect(resolveMobileTab("/archive")).toBe("library");

    expect(resolveMobileTab("/books")).toBe("books");
    expect(resolveMobileTab("/books/book_9")).toBe("books");

    expect(resolveMobileTab("/tasks")).toBe("tasks");
    expect(resolveMobileTab("/review")).toBe("review");
  });

  it("hides the bottom tab bar on deep editor, reader, and highlight detail paths", () => {
    expect(isMobileDetailPath("/notes")).toBe(false);
    expect(isMobileDetailPath("/notes/n_1")).toBe(true);

    expect(isMobileDetailPath("/books")).toBe(false);
    expect(isMobileDetailPath("/books/b_1")).toBe(true);

    expect(isMobileDetailPath("/inbox")).toBe(false);
    expect(isMobileDetailPath("/inbox/hl_1")).toBe(true);
    expect(isMobileDetailPath("/highlights")).toBe(false);
    expect(isMobileDetailPath("/highlights/hl_1")).toBe(true);
    expect(isMobileDetailPath("/with-notes")).toBe(false);
    expect(isMobileDetailPath("/with-notes/hl_1")).toBe(true);

    expect(isMobileDetailPath("/tags/focus")).toBe(false);
    expect(isMobileDetailPath("/tags/focus/hl_1")).toBe(true);
    expect(isMobileDetailPath("/domains/nytimes.com")).toBe(false);
    expect(isMobileDetailPath("/domains/nytimes.com/hl_1")).toBe(true);

    expect(isMobileDetailPath("/collections/c_1")).toBe(false);
    expect(isMobileDetailPath("/collections/c_1/notes/n_1")).toBe(true);
    expect(isMobileDetailPath("/collections/c_1/highlights/h_1")).toBe(true);

    expect(isMobileDetailPath("/library")).toBe(false);
    expect(isMobileDetailPath("/tasks")).toBe(false);
    expect(isMobileDetailPath("/review")).toBe(false);
    expect(isMobileDetailPath("/archive")).toBe(false);
  });

  it("distinguishes pushed Library subroutes from root tabs", () => {
    expect(isMobileLibrarySubroute("/library")).toBe(false);
    expect(isMobileLibrarySubroute("/notes")).toBe(false);
    expect(isMobileLibrarySubroute("/inbox")).toBe(true);
    expect(isMobileLibrarySubroute("/highlights")).toBe(true);
    expect(isMobileLibrarySubroute("/with-notes")).toBe(true);
    expect(isMobileLibrarySubroute("/collections/c_1")).toBe(true);
    expect(isMobileLibrarySubroute("/tags/ios")).toBe(true);
    expect(isMobileLibrarySubroute("/domains/apple.com")).toBe(true);
    expect(isMobileLibrarySubroute("/archive")).toBe(true);
  });

  it("exposes clean root paths for all 5 bottom tabs", () => {
    expect(Object.keys(MOBILE_TAB_PATHS)).toEqual([
      "notes",
      "library",
      "books",
      "tasks",
      "review",
    ]);
    expect(MOBILE_TAB_PATHS.library).toBe("/library");
  });
});
