export type MobileTabId = "notes" | "library" | "books" | "tasks" | "review";

export const MOBILE_TAB_PATHS: Record<MobileTabId, string> = {
  notes: "/notes",
  library: "/library",
  books: "/books",
  tasks: "/tasks",
  review: "/review",
};

/**
 * Resolves which of the 5 bottom tabs owns a given dashboard route pathname.
 */
export function resolveMobileTab(pathname: string): MobileTabId {
  if (/^\/books(?:\/|$)/.test(pathname)) return "books";
  if (/^\/tasks(?:\/|$)/.test(pathname)) return "tasks";
  if (/^\/review(?:\/|$)/.test(pathname)) return "review";
  if (
    /^\/(library|inbox|highlights|with-notes|collections|tags|domains|archive)(?:\/|$)/.test(
      pathname,
    )
  ) {
    return "library";
  }
  return "notes";
}

/**
 * Deep canvas views (Note/Whiteboard Editor, Highlight Detail, Book Reader,
 * Anki Study Session) hide the bottom tab bar on iPhone to maximize reading,
 * writing, and study space — matching Apple Notes, Apple Books, and AnkiMobile.
 */
export function isMobileDetailPath(pathname: string): boolean {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) return false;

  const [head, second, third, fourth] = parts;
  if (head === "notes" && Boolean(second)) return true;
  if (head === "books" && Boolean(second)) return true;
  if (
    (head === "inbox" || head === "highlights" || head === "with-notes") &&
    Boolean(second)
  ) {
    return true;
  }
  if ((head === "tags" || head === "domains") && Boolean(third)) {
    return true;
  }
  if (
    head === "collections" &&
    Boolean(second) &&
    (third === "notes" || third === "highlights") &&
    Boolean(fourth)
  ) {
    return true;
  }
  return false;
}

/**
 * Returns whether the current pathname is a pushed second-level Library view
 * (Inbox, All Highlights, Annotated, Collection, Tag, Domain, Archive) that
 * should show a `< Library` back button on mobile.
 */
export function isMobileLibrarySubroute(pathname: string): boolean {
  return /^\/(inbox|highlights|with-notes|collections|tags|domains|archive)(?:\/|$)/.test(
    pathname,
  );
}
