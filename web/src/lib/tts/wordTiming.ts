export type WordTiming = {
  wordIndex: number;
  text: string;
  start: number;
  end: number;
};

type DecodedWav = {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
};

/**
 * Lightweight RIFF/WAV reader supporting PCM int16/int32 and IEEE float32
 * without spinning up an AudioContext decode pass.
 */
function decodeWav(buffer: ArrayBuffer): DecodedWav | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);

  const readTag = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    );

  if (readTag(0) !== "RIFF" || readTag(8) !== "WAVE") return null;

  let offset = 12;
  let audioFormat = 0;
  let channels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.byteLength) {
    const id = readTag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;

    if (id === "fmt " && size >= 16 && body + 16 <= buffer.byteLength) {
      audioFormat = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true) || 1;
      sampleRate = view.getUint32(body + 4, true) || 24000;
      bitsPerSample = view.getUint16(body + 14, true) || 16;
    } else if (id === "data") {
      dataOffset = body;
      dataSize = Math.min(size, buffer.byteLength - body);
      break;
    }

    // Chunks are padded to even byte lengths.
    offset = body + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) return null;

  const bytesPerSample = bitsPerSample / 8;
  const totalFrames = Math.floor(dataSize / (bytesPerSample * channels));
  if (totalFrames <= 0) return null;

  // Downsample straight to mono envelope samples for fast analysis.
  const samples = new Float32Array(totalFrames);

  if (audioFormat === 3 && bitsPerSample === 32) {
    for (let i = 0; i < totalFrames; i++) {
      samples[i] = view.getFloat32(dataOffset + i * channels * 4, true);
    }
  } else if (audioFormat === 1 && bitsPerSample === 16) {
    for (let i = 0; i < totalFrames; i++) {
      samples[i] = view.getInt16(dataOffset + i * channels * 2, true) / 32768;
    }
  } else if (audioFormat === 1 && bitsPerSample === 32) {
    for (let i = 0; i < totalFrames; i++) {
      samples[i] =
        view.getInt32(dataOffset + i * channels * 4, true) / 2147483648;
    }
  } else {
    return null;
  }

  return {
    samples,
    sampleRate,
    duration: totalFrames / sampleRate,
  };
}

function estimateSyllables(rawWord: string): number {
  const letters = rawWord.toLowerCase().replace(/[^a-z]/g, "");
  if (!letters) return 1;
  if (letters.length <= 3) return 1;

  // Strip silent trailing -e (keep -le like "table").
  let normalized = letters;
  if (normalized.endsWith("e") && !normalized.endsWith("le")) {
    normalized = normalized.slice(0, -1);
  }
  const groups = normalized.match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

function punctuationPauseWeight(rawWord: string): {
  weight: number;
  hasPause: boolean;
} {
  const trimmed = rawWord.replace(/["'”’)\]]+$/g, "");
  if (/[.!?…]$/.test(trimmed)) return { weight: 1.6, hasPause: true };
  if (/[,;:—–]$/.test(trimmed)) return { weight: 0.9, hasPause: true };
  return { weight: 0, hasPause: false };
}

function tokenizeWords(text: string): string[] {
  return text.match(/\S+/g) ?? [];
}

let sharedDecodeCtx: AudioContext | null = null;

async function decodeCompressedAudio(
  buffer: ArrayBuffer,
): Promise<DecodedWav | null> {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    if (!sharedDecodeCtx || sharedDecodeCtx.state === "closed") {
      sharedDecodeCtx = new AudioCtx();
    }
    const decoded = await sharedDecodeCtx.decodeAudioData(buffer.slice(0));
    const samples = decoded.getChannelData(0);
    return {
      samples: new Float32Array(samples),
      sampleRate: decoded.sampleRate,
      duration: decoded.duration,
    };
  } catch {
    return null;
  }
}

/**
 * Estimates per-word start/end timestamps (in seconds) for a synthesized audio
 * chunk (WAV from Kokoro OR MP3/OGG from Google Chirp 3 / Azure Neural) by
 * combining syllable + punctuation weighting with the real audio amplitude
 * envelope (silence trimming + pause valley snapping).
 */
export async function computeWordTimings(
  text: string,
  blob: Blob,
  fallbackDuration?: number,
): Promise<WordTiming[]> {
  const words = tokenizeWords(text);
  if (words.length === 0) return [];

  let wav: DecodedWav | null;
  try {
    const buffer = await blob.arrayBuffer();
    wav = decodeWav(buffer) ?? (await decodeCompressedAudio(buffer));
  } catch {
    wav = null;
  }

  const duration =
    wav?.duration ??
    (fallbackDuration &&
    Number.isFinite(fallbackDuration) &&
    fallbackDuration > 0
      ? fallbackDuration
      : Math.max(0.4, words.length * 0.34));

  // Build 10 ms RMS energy frames for speech boundary detection.
  let speechStart = 0;
  let speechEnd = duration;
  let frameRms: Float32Array | null = null;
  const frameSec = 0.01;

  if (wav && wav.samples.length > 0) {
    const samplesPerFrame = Math.max(1, Math.floor(wav.sampleRate * frameSec));
    const frameCount = Math.floor(wav.samples.length / samplesPerFrame);
    if (frameCount > 4) {
      frameRms = new Float32Array(frameCount);
      let peakRms = 0;
      for (let f = 0; f < frameCount; f++) {
        let sumSq = 0;
        const start = f * samplesPerFrame;
        for (let i = 0; i < samplesPerFrame; i++) {
          const s = wav.samples[start + i];
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / samplesPerFrame);
        frameRms[f] = rms;
        if (rms > peakRms) peakRms = rms;
      }

      if (peakRms > 0.001) {
        const threshold = Math.max(peakRms * 0.055, 0.0025);
        let firstActive = 0;
        while (firstActive < frameCount && frameRms[firstActive] < threshold) {
          firstActive++;
        }
        let lastActive = frameCount - 1;
        while (lastActive > firstActive && frameRms[lastActive] < threshold) {
          lastActive--;
        }
        speechStart = Math.max(0, firstActive * frameSec - 0.02);
        speechEnd = Math.min(duration, (lastActive + 1) * frameSec + 0.03);
      }
    }
  }

  const usableDuration = Math.max(0.1, speechEnd - speechStart);

  // Weight each word's spoken duration + trailing pause.
  const wordMeta = words.map((word) => {
    const syllables = estimateSyllables(word);
    const bareLen = word.replace(/[^a-zA-Z0-9]/g, "").length;
    const isNumber = /\d/.test(word);
    const pause = punctuationPauseWeight(word);
    const speakWeight =
      syllables * 0.85 + Math.min(bareLen, 14) * 0.08 + (isNumber ? 0.8 : 0);
    return {
      text: word,
      speakWeight: Math.max(0.35, speakWeight),
      pauseWeight: pause.weight,
      hasPause: pause.hasPause,
    };
  });

  const totalWeight = wordMeta.reduce(
    (sum, w) => sum + w.speakWeight + w.pauseWeight,
    0,
  );

  // Initial proportional boundaries.
  const boundaries = new Array<number>(words.length + 1);
  boundaries[0] = speechStart;
  let acc = 0;
  for (let i = 0; i < wordMeta.length; i++) {
    acc += wordMeta[i].speakWeight;
    boundaries[i + 1] = speechStart + (acc / totalWeight) * usableDuration;
    acc += wordMeta[i].pauseWeight;
  }
  boundaries[words.length] = speechEnd;

  // Snap punctuation pause ends to the quietest nearby RMS valley so clauses
  // stay locked to real breath pauses in Kokoro's output.
  if (frameRms && frameRms.length > 10) {
    const searchFrames = Math.round(0.22 / frameSec);
    for (let i = 0; i < wordMeta.length - 1; i++) {
      if (!wordMeta[i].hasPause) continue;
      const expectedFrame = Math.round(boundaries[i + 1] / frameSec);
      const minBound = boundaries[i] + 0.08;
      const maxBound = boundaries[i + 2] - 0.08;
      const lo = Math.max(
        Math.ceil(minBound / frameSec),
        expectedFrame - searchFrames,
      );
      const hi = Math.min(
        Math.floor(maxBound / frameSec),
        expectedFrame + searchFrames,
        frameRms.length - 1,
      );
      if (lo >= hi) continue;

      let bestFrame = expectedFrame;
      let bestEnergy = Infinity;
      for (let f = lo; f <= hi; f++) {
        // 3-frame smoothing reduces single-sample dips inside consonants.
        const energy =
          (frameRms[Math.max(0, f - 1)] +
            frameRms[f] +
            frameRms[Math.min(frameRms.length - 1, f + 1)]) /
          3;
        if (energy < bestEnergy) {
          bestEnergy = energy;
          bestFrame = f;
        }
      }
      boundaries[i + 1] = bestFrame * frameSec;
    }
  }

  // Build strictly monotonic timings.
  const timings: WordTiming[] = [];
  for (let i = 0; i < words.length; i++) {
    const start = i === 0 ? boundaries[0] : timings[i - 1].end;
    const end = Math.max(start + 0.04, boundaries[i + 1]);
    timings.push({
      wordIndex: i,
      text: words[i],
      start,
      end,
    });
  }

  // Ensure the final word stretches cleanly to the end of audible speech.
  if (timings.length > 0) {
    timings[timings.length - 1].end = Math.max(
      timings[timings.length - 1].start + 0.04,
      speechEnd,
    );
  }

  return timings;
}

/** Finds the active word index for the current playback time (seconds). */
export function findActiveWordIndex(
  timings: WordTiming[],
  currentTime: number,
): number {
  if (timings.length === 0) return -1;
  if (currentTime < timings[0].start) return 0;

  let lo = 0;
  let hi = timings.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const item = timings[mid];
    if (currentTime < item.start) {
      hi = mid - 1;
    } else if (currentTime >= item.end) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return Math.min(timings.length - 1, Math.max(0, lo));
}
