import { KokoroTTS } from "kokoro-js";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
const DEFAULT_VOICE = "af_heart";

type Backend = "webgpu" | "wasm";

type WorkerRequest =
  | { type: "load" }
  | {
      type: "generate";
      id: number;
      text: string;
      voice?: string;
    };

type ProgressInfo = {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
};

let ttsInstance: KokoroTTS | null = null;
let loadPromise: Promise<{ backend: Backend }> | null = null;
let activeBackend: Backend | null = null;

// Track per-file progress so the overall bar stays smooth and monotonic across
// config, tokenizer, voice weights, and the ONNX model file.
const fileProgress = new Map<string, { loaded: number; total: number }>();

function emitProgress(info: ProgressInfo) {
  if (
    info.file &&
    typeof info.loaded === "number" &&
    typeof info.total === "number" &&
    info.total > 0
  ) {
    fileProgress.set(info.file, { loaded: info.loaded, total: info.total });
    let loadedSum = 0;
    let totalSum = 0;
    for (const entry of fileProgress.values()) {
      loadedSum += entry.loaded;
      totalSum += entry.total;
    }
    const overall =
      totalSum > 0 ? (loadedSum / totalSum) * 100 : (info.progress ?? 0);
    self.postMessage({
      type: "load-progress",
      progress: overall,
      status: info.status ?? "progress",
      file: info.file,
    });
    return;
  }

  if (typeof info.progress === "number") {
    self.postMessage({
      type: "load-progress",
      progress: info.progress,
      status: info.status ?? "progress",
      file: info.file,
    });
  }
}

async function detectWebGpu(): Promise<boolean> {
  try {
    const ua = navigator.userAgent ?? "";
    const isMobile = /iP(hone|ad|od)|Android|Mobile/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua);
    // Avoid WebGPU fp32 (326MB+ / 700MB unified RAM) on mobile & Safari where
    // tight WebContent memory ceilings cause immediate Jetsam/OOM tab crashes.
    if (isMobile || isSafari) return false;
    const gpu = (
      navigator as Navigator & {
        gpu?: { requestAdapter?: () => Promise<unknown | null> };
      }
    ).gpu;
    if (!gpu || typeof gpu.requestAdapter !== "function") return false;
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function isLowMemoryOrMobileDevice(): boolean {
  try {
    const ua = navigator.userAgent ?? "";
    if (/iP(hone|ad|od)|Android|Mobile/i.test(ua)) return true;
    const mem = (navigator as Navigator & { deviceMemory?: number })
      .deviceMemory;
    if (typeof mem === "number" && mem <= 4) return true;
  } catch {
    // Ignore feature detection failures.
  }
  return false;
}

async function loadModel(): Promise<{ backend: Backend }> {
  if (ttsInstance && activeBackend) {
    return { backend: activeBackend };
  }
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    fileProgress.clear();
    const lowMem = isLowMemoryOrMobileDevice();
    const hasWebGpu = !lowMem && (await detectWebGpu());

    if (hasWebGpu) {
      try {
        const instance = await KokoroTTS.from_pretrained(MODEL_ID, {
          device: "webgpu",
          // kokoro-js maintainers recommend fp32 on WebGPU for clean, fast inference.
          dtype: "fp32",
          progress_callback: (info) => emitProgress(info as ProgressInfo),
        });
        ttsInstance = instance;
        activeBackend = "webgpu";
        self.postMessage({ type: "ready", backend: "webgpu" });
        return { backend: "webgpu" as const };
      } catch {
        // Gracefully fall back to quantized WASM if WebGPU init fails.
        fileProgress.clear();
      }
    }

    const instance = await KokoroTTS.from_pretrained(MODEL_ID, {
      device: "wasm",
      dtype: lowMem ? "q4" : "q8",
      progress_callback: (info) => emitProgress(info as ProgressInfo),
    });
    ttsInstance = instance;
    activeBackend = "wasm";
    self.postMessage({ type: "ready", backend: "wasm" });
    return { backend: "wasm" as const };
  })();

  try {
    return await loadPromise;
  } catch (err) {
    loadPromise = null;
    throw err;
  }
}

// Serialize inference inside ONNX Runtime so concurrent prefetch requests
// never race on the same session.
let generateQueue: Promise<void> = Promise.resolve();

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === "load") {
    void loadModel().catch((err) => {
      self.postMessage({
        type: "load-error",
        message:
          err instanceof Error ? err.message : "Failed to load voice model.",
      });
    });
    return;
  }

  if (msg.type === "generate") {
    generateQueue = generateQueue
      .then(async () => {
        if (!ttsInstance) {
          await loadModel();
        }
        const voice = (msg.voice ?? DEFAULT_VOICE) as Parameters<
          KokoroTTS["generate"]
        >[1] extends infer O
          ? O extends { voice?: infer V }
            ? V
            : never
          : never;

        const audio = await ttsInstance!.generate(msg.text, {
          voice,
          speed: 1,
        });
        const blob = audio.toBlob();
        self.postMessage({
          type: "audio",
          id: msg.id,
          blob,
        });
      })
      .catch((err) => {
        self.postMessage({
          type: "generate-error",
          id: msg.id,
          message:
            err instanceof Error ? err.message : "Failed to generate audio.",
        });
      });
  }
});
