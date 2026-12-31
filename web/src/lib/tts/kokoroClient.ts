export type KokoroBackend = "webgpu" | "wasm";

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
  return readyBackend !== null;
}

export function getKokoroBackend(): KokoroBackend | null {
  return readyBackend;
}

export function loadKokoro(
  onProgress?: (progress: number) => void,
): Promise<KokoroBackend> {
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
  const w = ensureWorker();
  const id = nextRequestId++;

  return new Promise<Blob>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ type: "generate", id, text, voice });
  });
}
