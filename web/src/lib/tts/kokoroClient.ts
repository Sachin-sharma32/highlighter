export type KokoroBackend = "webgpu" | "wasm";

type DevTestTtsHook = {
  chunkDurationMs?: number;
};

function getDevTestTtsHook(): DevTestTtsHook | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const hook = (window as Window & { __MARGINALIA_TEST_TTS__?: DevTestTtsHook })
    .__MARGINALIA_TEST_TTS__;
  return hook && typeof hook === "object" ? hook : null;
}

function createSilentWavBlob(durationMs: number): Blob {
  const sampleRate = 8000;
  const clampedMs = Math.max(80, Math.min(10_000, Math.round(durationMs)));
  const numSamples = Math.max(1, Math.floor((sampleRate * clampedMs) / 1000));
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);
  return new Blob([buffer], { type: "audio/wav" });
}

type WorkerResponse =
  | { type: "load-progress"; progress: number; status: string; file?: string }
  | { type: "ready"; backend: KokoroBackend }
  | { type: "load-error"; message: string }
  | { type: "audio"; id: number; blob: Blob }
  | { type: "generate-error"; id: number; message: string };

type PendingRequest = {
  resolve: (blob: Blob) => void;
  reject: (err: Error) => void;
};

let worker: Worker | null = null;
let readyBackend: KokoroBackend | null = null;
let loadPromise: Promise<KokoroBackend> | null = null;
let nextRequestId = 1;
const pending = new Map<number, PendingRequest>();
const progressListeners = new Set<(progress: number) => void>();

function ensureWorker(): Worker {
  if (worker) return worker;

  worker = new Worker(new URL("./kokoro.worker.ts", import.meta.url), {
    type: "module",
  });

  worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
    const msg = event.data;

    if (msg.type === "load-progress") {
      for (const listener of progressListeners) {
        listener(msg.progress);
      }
      return;
    }

    if (msg.type === "ready") {
      readyBackend = msg.backend;
      return;
    }

    if (msg.type === "audio") {
      const entry = pending.get(msg.id);
      if (entry) {
        pending.delete(msg.id);
        entry.resolve(msg.blob);
      }
      return;
    }

    if (msg.type === "generate-error") {
      const entry = pending.get(msg.id);
      if (entry) {
        pending.delete(msg.id);
        entry.reject(new Error(msg.message));
      }
    }
  });

  worker.addEventListener("error", (event) => {
    const message = event.message || "Voice worker encountered an error.";
    for (const [, entry] of pending) {
      entry.reject(new Error(message));
    }
    pending.clear();
    loadPromise = null;
    readyBackend = null;
  });

  return worker;
}

export function isKokoroLoaded(): boolean {
  if (getDevTestTtsHook()) return true;
  return readyBackend !== null;
}

export function getKokoroBackend(): KokoroBackend | null {
  if (getDevTestTtsHook()) return "wasm";
  return readyBackend;
}

export function loadKokoro(
  onProgress?: (progress: number) => void,
): Promise<KokoroBackend> {
  if (getDevTestTtsHook()) {
    onProgress?.(100);
    return Promise.resolve("wasm");
  }
  if (readyBackend) return Promise.resolve(readyBackend);

  if (onProgress) {
    progressListeners.add(onProgress);
  }

  if (!loadPromise) {
    const w = ensureWorker();
    loadPromise = new Promise<KokoroBackend>((resolve, reject) => {
      const onMessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (msg.type === "ready") {
          w.removeEventListener("message", onMessage);
          readyBackend = msg.backend;
          resolve(msg.backend);
        } else if (msg.type === "load-error") {
          w.removeEventListener("message", onMessage);
          loadPromise = null;
          reject(new Error(msg.message));
        }
      };
      w.addEventListener("message", onMessage);
      w.postMessage({ type: "load" });
    });
  }

  return loadPromise.finally(() => {
    if (onProgress) {
      progressListeners.delete(onProgress);
    }
  });
}

export function synthesizeChunk(
  text: string,
  voice = "af_heart",
): Promise<Blob> {
  const testHook = getDevTestTtsHook();
  if (testHook) {
    return Promise.resolve(
      createSilentWavBlob(testHook.chunkDurationMs ?? 1200),
    );
  }
  const w = ensureWorker();
  const id = nextRequestId++;

  return new Promise<Blob>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ type: "generate", id, text, voice });
  });
}

export async function isKokoroCached(): Promise<boolean> {
  if (isKokoroLoaded()) return true;
  if (typeof caches === "undefined") return false;
  try {
    const cache = await caches.open("transformers-cache");
    const keys = await cache.keys();
    return keys.some((req) => req.url.toLowerCase().includes("kokoro-82m"));
  } catch {
    return false;
  }
}

export async function clearKokoroCache(): Promise<void> {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const [, entry] of pending) {
    entry.reject(new Error("Kokoro model was removed."));
  }
  pending.clear();
  loadPromise = null;
  readyBackend = null;

  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open("transformers-cache");
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((req) => req.url.toLowerCase().includes("kokoro-82m"))
        .map((req) => cache.delete(req)),
    );
  } catch {
    // Ignore CacheStorage errors.
  }
  try {
    await caches.delete("kokoro-voices");
  } catch {
    // Ignore CacheStorage errors.
  }
}
