import { create } from "zustand";
import type { DesktopUpdateInfo, DesktopUpdateProgress } from "@/lib/desktop";

const AUTO_UPDATE_ATTEMPT_KEY = "marginalia.autoUpdateAttempt.v1";
const AUTO_UPDATE_COOLDOWN_MS = 10 * 60 * 1_000;

export interface DesktopUpdaterStore {
  availableUpdate: DesktopUpdateInfo | null;
  installing: boolean;
  progress: DesktopUpdateProgress | null;
  setAvailableUpdate: (update: DesktopUpdateInfo | null) => void;
  setInstalling: (installing: boolean) => void;
  setProgress: (progress: DesktopUpdateProgress | null) => void;
}

export const useDesktopUpdaterStore = create<DesktopUpdaterStore>((set) => ({
  availableUpdate: null,
  installing: false,
  progress: null,
  setAvailableUpdate: (availableUpdate) => set({ availableUpdate }),
  setInstalling: (installing) => set({ installing }),
  setProgress: (progress) => set({ progress }),
}));

/**
 * Determines whether a detected update should auto-install immediately on app launch:
 * - Only on startup checks (not mid-session background polls while the user is working)
 * - Only in production release builds (`!isDev`)
 * - Not recently attempted for the same version within the cooldown window (avoids retry loops)
 */
export function shouldAutoInstallOnStartup(params: {
  isStartupCheck: boolean;
  isDev: boolean;
  version: string;
  nowMs?: number;
}): boolean {
  if (!params.isStartupCheck || params.isDev) return false;
  const now = params.nowMs ?? Date.now();
  try {
    const raw = localStorage.getItem(AUTO_UPDATE_ATTEMPT_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { version?: string; at?: number };
    if (
      parsed.version === params.version &&
      typeof parsed.at === "number" &&
      now - parsed.at < AUTO_UPDATE_COOLDOWN_MS
    ) {
      return false;
    }
  } catch {
    return true;
  }
  return true;
}

export function recordStartupAutoUpdateAttempt(
  version: string,
  nowMs: number = Date.now(),
): void {
  try {
    localStorage.setItem(
      AUTO_UPDATE_ATTEMPT_KEY,
      JSON.stringify({ version, at: nowMs }),
    );
  } catch {
    // Ignore storage errors
  }
}

export function computeUpdatePercent(
  progress: DesktopUpdateProgress | null,
): number | null {
  if (!progress || !progress.total || progress.total <= 0) return null;
  return Math.min(
    100,
    Math.round((progress.downloaded / progress.total) * 100),
  );
}
