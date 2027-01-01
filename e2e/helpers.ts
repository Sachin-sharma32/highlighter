import { type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

function resolveConvexUrl(): string {
  if (process.env.VITE_CONVEX_URL?.trim()) {
    return process.env.VITE_CONVEX_URL.trim();
  }
  const envLocalPath = path.resolve(__dirname, "../.env.local");
  if (fs.existsSync(envLocalPath)) {
    const lines = fs.readFileSync(envLocalPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (trimmed.startsWith("VITE_CONVEX_URL=")) {
        const val = trimmed.slice("VITE_CONVEX_URL=".length).trim();
        if (val) return val.replace(/^["']|["']$/g, "");
      }
    }
  }
  return "http://127.0.0.1:3210";
}

const CONVEX_URL = resolveConvexUrl();

/**
 * Signs in as a test user by hitting the dev-only /test-signin route.
 * Requires VITE_CONVEX_URL to be set and a running Convex dev/test backend
 * with AUTH_ENABLE_PLAYWRIGHT=1.
 */
export async function signInAs(page: Page, email = "test@marginalia.dev") {
  await page.goto(`/test-signin?email=${encodeURIComponent(email)}`);
  await page.waitForURL((url) => url.pathname === "/", { timeout: 20_000 });
}

/**
 * Seeds a highlight directly via Convex HTTP mutation API.
 */
export async function seedHighlight(data: {
  email: string;
  url: string;
  title: string;
  text: string;
  color?: "amber" | "rose" | "sage" | "sky" | "violet";
  note?: string;
  tags?: string[];
  sourceType?: "web" | "youtube";
  youtubeVideoId?: string;
  clipStart?: number;
  clipEnd?: number;
  youtubeChannelTitle?: string;
}) {
  const res = await fetch(`${CONVEX_URL}/api/mutation`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      path: "testing:seedHighlight",
      args: {
        email: data.email,
        url: data.url,
        title: data.title,
        text: data.text,
        color: data.color ?? "amber",
        note: data.note,
        tags: data.tags,
        sourceType: data.sourceType,
        youtubeVideoId: data.youtubeVideoId,
        clipStart: data.clipStart,
        clipEnd: data.clipEnd,
        youtubeChannelTitle: data.youtubeChannelTitle,
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`seedHighlight failed (${res.status}): ${body}`);
  }
  const json = (await res.json()) as {
    status?: string;
    errorMessage?: string;
  };
  if (json.status === "error") {
    throw new Error(`seedHighlight error: ${json.errorMessage ?? "unknown"}`);
  }
  return json;
}

export async function resetDb(email = "test@marginalia.dev") {
  const res = await fetch(`${CONVEX_URL}/api/mutation`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      path: "testing:resetUserData",
      args: { email },
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`resetDb failed (${res.status}): ${body}`);
  }
  const json = (await res.json()) as {
    status?: string;
    errorMessage?: string;
  };
  if (json.status === "error") {
    throw new Error(`resetDb error: ${json.errorMessage ?? "unknown"}`);
  }
  return json;
}

export function getExtensionDistPath(): string {
  return path.resolve(__dirname, "../extension/dist");
}
