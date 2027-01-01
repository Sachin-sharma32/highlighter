"""On-demand local Qwen3-TTS FastAPI server for Marginalia.

Design goals:
- NEVER runs at boot / 24-7: only runs while `start-qwen-tts.bat` is open.
- Lazy loads the model on first `/synthesize` call.
- Automatically unloads the model from GPU VRAM after IDLE_UNLOAD_SECONDS
  so the RTX 3050 returns to low-power idle automatically.
- Supports both http://localhost:5173 and https://highlighter-web-gdqs.vercel.app
  via CORS + Chrome Private Network Access headers.
"""

from __future__ import annotations

import asyncio
import io
import os
import time
from contextlib import asynccontextmanager
from typing import Literal

import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, Field

from emotion import EMOTION_INSTRUCTIONS, detect_emotion

MODEL_ID = os.environ.get("QWEN_TTS_MODEL", "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice")
IDLE_UNLOAD_SECONDS = int(os.environ.get("QWEN_TTS_IDLE_UNLOAD_SECONDS", "900"))
DEFAULT_SPEAKER = os.environ.get("QWEN_TTS_DEFAULT_SPEAKER", "Ryan")

# Built-in speakers supported by Qwen3-TTS-12Hz-1.7B-CustomVoice
SPEAKERS = [
    {"id": "Ryan", "label": "Ryan", "note": "English · dynamic, expressive male"},
    {"id": "Aiden", "label": "Aiden", "note": "English · warm, clear male"},
    {"id": "Serena", "label": "Serena", "note": "Warm, gentle female"},
    {"id": "Vivian", "label": "Vivian", "note": "Crisp, bright female"},
    {"id": "Dylan", "label": "Dylan", "note": "Clear, youthful male"},
    {"id": "Eric", "label": "Eric", "note": "Lively, articulate male"},
    {"id": "Uncle_Fu", "label": "Uncle Fu", "note": "Deep, mellow mature male"},
    {"id": "Ono_Anna", "label": "Ono Anna", "note": "Playful, light female"},
    {"id": "Sohee", "label": "Sohee", "note": "Warm, emotional female"},
]
VALID_SPEAKERS = {s["id"] for s in SPEAKERS}

_model = None
_model_lock = asyncio.Lock()
_last_used_at: float | None = None
_idle_task: asyncio.Task[None] | None = None


def _gpu_info() -> dict[str, object]:
    if not torch.cuda.is_available():
        return {"device": "cpu", "name": "CPU", "free_mb": None, "total_mb": None}
    free_b, total_b = torch.cuda.mem_get_info(0)
    return {
        "device": "cuda:0",
        "name": torch.cuda.get_device_name(0),
        "free_mb": round(free_b / (1024 * 1024)),
        "total_mb": round(total_b / (1024 * 1024)),
    }


def _unload_model_sync() -> bool:
    global _model, _last_used_at
    if _model is None:
        return False
    print("[Qwen3-TTS] Unloading model from VRAM to save power...")
    _model = None
    _last_used_at = None
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.ipc_collect()
    return True


def _load_model_sync():
    global _model
    if _model is not None:
        return _model

    from qwen_tts import Qwen3TTSModel

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if device.startswith("cuda") else torch.float32
    print(f"[Qwen3-TTS] Loading {MODEL_ID} on {device} ({dtype})...")
    t0 = time.perf_counter()
    _model = Qwen3TTSModel.from_pretrained(
        MODEL_ID,
        device_map=device,
        dtype=dtype,
        attn_implementation="sdpa",
    )
    print(f"[Qwen3-TTS] Model ready in {time.perf_counter() - t0:.2f}s")
    return _model


def _synthesize_sync(
    text: str,
    speaker: str,
    language: str,
    instruct: str,
) -> tuple[bytes, float, float]:
    model = _load_model_sync()
    t0 = time.perf_counter()
    wavs, sample_rate = model.generate_custom_voice(
        text=text,
        language=language,
        speaker=speaker,
        instruct=instruct,
    )
    gen_s = time.perf_counter() - t0
    wav = wavs[0]
    audio_s = float(len(wav)) / float(sample_rate) if sample_rate else 0.0

    buf = io.BytesIO()
    sf.write(buf, wav, sample_rate, format="WAV", subtype="PCM_16")
    return buf.getvalue(), gen_s, audio_s


async def _idle_watchdog() -> None:
    while True:
        await asyncio.sleep(30)
        if _model is None or _last_used_at is None:
            continue
        idle_for = time.time() - _last_used_at
        if idle_for >= IDLE_UNLOAD_SECONDS:
            async with _model_lock:
                if (
                    _model is not None
                    and _last_used_at is not None
                    and (time.time() - _last_used_at) >= IDLE_UNLOAD_SECONDS
                ):
                    _unload_model_sync()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _idle_task
    print(
        f"[Qwen3-TTS] Server ready on http://127.0.0.1:8008 "
        f"(model lazy-loads on first play, auto-unloads after {IDLE_UNLOAD_SECONDS // 60}m idle)"
    )
    _idle_task = asyncio.create_task(_idle_watchdog())
    try:
        yield
    finally:
        if _idle_task:
            _idle_task.cancel()
        _unload_model_sync()


app = FastAPI(title="Marginalia Local Qwen3-TTS", lifespan=lifespan)


@app.middleware("http")
async def add_cors_and_pna(request: Request, call_next):
    # Support Chrome/Edge Private Network Access so HTTPS Vercel can call 127.0.0.1.
    origin = request.headers.get("origin") or "*"
    if request.method == "OPTIONS":
        resp = Response(status_code=204)
    else:
        resp = await call_next(request)

    resp.headers["Access-Control-Allow-Origin"] = origin
    resp.headers["Vary"] = "Origin"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Allow-Private-Network"] = "true"
    resp.headers["Access-Control-Expose-Headers"] = (
        "X-Detected-Emotion, X-Instruct, X-Gen-Seconds, X-Audio-Seconds"
    )
    return resp


class SynthesizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=2500)
    speaker: str = Field(default=DEFAULT_SPEAKER)
    language: str = Field(default="English")
    emotion_mode: Literal["auto", "calm", "custom"] = Field(default="auto")
    instruct: str | None = Field(default=None, max_length=400)


@app.get("/health")
async def health():
    idle_s = round(time.time() - _last_used_at, 1) if _last_used_at else None
    return {
        "ok": True,
        "engine": "qwen3-tts",
        "model": MODEL_ID,
        "loaded": _model is not None,
        "idle_seconds": idle_s,
        "idle_unload_seconds": IDLE_UNLOAD_SECONDS,
        "default_speaker": DEFAULT_SPEAKER,
        "speakers": SPEAKERS,
        "gpu": _gpu_info(),
    }


@app.post("/unload")
async def unload():
    async with _model_lock:
        unloaded = _unload_model_sync()
    return {"ok": True, "unloaded": unloaded, "gpu": _gpu_info()}


@app.post("/synthesize")
async def synthesize(req: SynthesizeRequest):
    global _last_used_at
    clean_text = req.text.strip()
    if not clean_text:
        raise HTTPException(status_code=400, detail="Text must not be empty.")

    speaker = req.speaker if req.speaker in VALID_SPEAKERS else DEFAULT_SPEAKER
    if req.emotion_mode == "custom" and req.instruct and req.instruct.strip():
        emotion_label = "custom"
        instruct = req.instruct.strip()
    elif req.emotion_mode == "calm":
        emotion_label = "calm"
        instruct = EMOTION_INSTRUCTIONS["calm"]
    else:
        emotion_label, instruct = detect_emotion(clean_text)

    async with _model_lock:
        try:
            wav_bytes, gen_s, audio_s = await asyncio.to_thread(
                _synthesize_sync,
                clean_text,
                speaker,
                req.language,
                instruct,
            )
            _last_used_at = time.time()
        except Exception as exc:  # pragma: no cover
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={
            "X-Detected-Emotion": emotion_label,
            "X-Instruct": instruct,
            "X-Gen-Seconds": f"{gen_s:.3f}",
            "X-Audio-Seconds": f"{audio_s:.3f}",
        },
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8008)
