use crate::hardware::{detect_system_hardware, score_model_compatibility, ModelCompatibility, SystemHardware};
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const EVENT_LOCAL_TTS_PROGRESS: &str = "desktop://local-tts-progress";

pub const MODEL_KOKORO: &str = "kokoro-82m";
pub const MODEL_ORPHEUS_Q4: &str = "orpheus-3b-q4";
pub const MODEL_ORPHEUS_Q8: &str = "orpheus-3b-q8";
pub const MODEL_F5_TTS: &str = "f5-tts";

const ORPHEUS_Q4_URL: &str =
    "https://huggingface.co/unsloth/orpheus-3b-0.1-ft-GGUF/resolve/main/orpheus-3b-0.1-ft-Q4_K_M.gguf";
const ORPHEUS_Q4_FILE: &str = "orpheus-3b-0.1-ft-Q4_K_M.gguf";
const ORPHEUS_Q4_BYTES: u64 = 2_092_569_120;

const ORPHEUS_Q8_URL: &str =
    "https://huggingface.co/unsloth/orpheus-3b-0.1-ft-GGUF/resolve/main/orpheus-3b-0.1-ft-Q8_0.gguf";
const ORPHEUS_Q8_FILE: &str = "orpheus-3b-0.1-ft-Q8_0.gguf";
const ORPHEUS_Q8_BYTES: u64 = 3_516_431_616;

const ORPHEUS_BRIDGE_SCRIPT: &str = r#"
import argparse
import io
import json
import os
import re
import sys
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import numpy as np
import torch

# PyTorch 2.11+ / 3.x removed torch.jit.script, which snac.layers decorates with.
if not hasattr(torch.jit, "script"):
    torch.jit.script = lambda fn, *args, **kwargs: fn

from snac import SNAC

TOKEN_RE = re.compile(r"<custom_token_(\d+)>")
SAMPLE_RATE = 24000

snac_model = None
llama_url = None


def load_snac():
    global snac_model
    if snac_model is None:
        snac_model = SNAC.from_pretrained("hubertsiuzdak/snac_24khz").eval()
    return snac_model


def parse_audio_codes(text):
    raw_ids = [int(m.group(1)) for m in TOKEN_RE.finditer(text)]
    # Keep complete 7-token SNAC frames
    trimmed = raw_ids[: (len(raw_ids) // 7) * 7]
    if not trimmed:
        return None

    l0, l1, l2 = [], [], []
    for i in range(0, len(trimmed), 7):
        frame = trimmed[i : i + 7]
        vals = [frame[j] - 10 - (j * 4096) for j in range(7)]
        if any(v < 0 or v >= 4096 for v in vals):
            continue
        l0.append(vals[0])
        l1.append(vals[1])
        l1.append(vals[4])
        l2.append(vals[2])
        l2.append(vals[3])
        l2.append(vals[5])
        l2.append(vals[6])

    if not l0:
        return None

    return [
        torch.tensor([l0], dtype=torch.int32),
        torch.tensor([l1], dtype=torch.int32),
        torch.tensor([l2], dtype=torch.int32),
    ]


def synthesize_wav_bytes(text, voice):
    prompt = f"<custom_token_3><|begin_of_text|>{voice}: {text}<|eot_id|><custom_token_4><custom_token_5><custom_token_1>"
    payload = json.dumps({
        "prompt": prompt,
        "n_predict": 1400,
        "temperature": 0.6,
        "top_p": 0.95,
        "repeat_penalty": 1.1,
        "stop": ["<custom_token_2>", "<|eot_id|>"],
        "stream": False,
    }).encode("utf-8")

    req = urllib.request.Request(
        f"{llama_url}/completion",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    content = data.get("content", "")
    codes = parse_audio_codes(content)
    if codes is None:
        raise RuntimeError("Orpheus returned no valid audio tokens for this text.")

    model = load_snac()
    with torch.no_grad():
        audio = model.decode(codes)

    samples = audio.squeeze().cpu().numpy()
    samples = np.clip(samples, -1.0, 1.0)
    pcm = (samples * 32767.0).astype(np.int16)

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _send_json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"ok": True, "model": "orpheus"})
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/synthesize":
            self._send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            body = json.loads(raw.decode("utf-8"))
            text = str(body.get("text", "")).strip()
            voice = str(body.get("voice") or "tara").strip().lower()
            if not text:
                self._send_json(400, {"error": "text is required"})
                return
            wav_bytes = synthesize_wav_bytes(text, voice)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav_bytes)))
            self.end_headers()
            self.wfile.write(wav_bytes)
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def main():
    global llama_url
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--llama-url", type=str, default="")
    parser.add_argument("--warmup", action="store_true")
    args = parser.parse_args()

    load_snac()
    if args.warmup:
        print("SNAC decoder ready", flush=True)
        return

    llama_url = args.llama_url.rstrip("/")
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"READY {server.server_address[1]}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
"#;

const F5_BRIDGE_SCRIPT: &str = r#"
import argparse
import io
import json
import os
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.resources import files

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import numpy as np
import torch
if not hasattr(torch.jit, "script"):
    torch.jit.script = lambda fn, *args, **kwargs: fn
from f5_tts.api import F5TTS

DEFAULT_REF_TEXT = "Some call me nature, others call me mother nature."
f5_model = None
default_ref_file = None


def load_f5():
    global f5_model, default_ref_file
    if f5_model is None:
        f5_model = F5TTS()
        default_ref_file = str(
            files("f5_tts").joinpath("infer/examples/basic/basic_ref_en.wav")
        )
    return f5_model


def synthesize_wav_bytes(text, ref_audio_path=None, ref_text=None):
    model = load_f5()
    use_ref = ref_audio_path if (ref_audio_path and os.path.isfile(ref_audio_path)) else default_ref_file
    use_ref_text = (ref_text or "").strip()
    if use_ref == default_ref_file and not use_ref_text:
        use_ref_text = DEFAULT_REF_TEXT

    wav, sr, _ = model.infer(
        ref_file=use_ref,
        ref_text=use_ref_text,
        gen_text=text,
        nfe_step=32,
        cfg_strength=2.0,
    )
    arr = np.asarray(wav, dtype=np.float32)
    arr = np.clip(arr, -1.0, 1.0)
    pcm = (arr * 32767.0).astype(np.int16)

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sr))
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _send_json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"ok": True, "model": "f5-tts"})
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/synthesize":
            self._send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            body = json.loads(raw.decode("utf-8"))
            text = str(body.get("text", "")).strip()
            ref_audio_path = body.get("refAudioPath")
            ref_text = body.get("refText")
            if not text:
                self._send_json(400, {"error": "text is required"})
                return
            wav_bytes = synthesize_wav_bytes(text, ref_audio_path, ref_text)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav_bytes)))
            self.end_headers()
            self.wfile.write(wav_bytes)
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--warmup", action="store_true")
    args = parser.parse_args()

    load_f5()
    if args.warmup:
        print("F5-TTS ready", flush=True)
        return

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"READY {server.server_address[1]}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTtsVoiceOption {
    pub id: &'static str,
    pub label: &'static str,
    pub note: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTtsModelInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub subtitle: &'static str,
    pub size_label: &'static str,
    pub required_disk_gb: f64,
    pub license: &'static str,
    pub runtime: &'static str, // "builtin" | "orpheus" | "f5-tts"
    pub supports_emotion_tags: bool,
    pub supports_voice_clone: bool,
    pub installed: bool,
    pub installing: bool,
    pub running: bool,
    pub disk_bytes: u64,
    pub compatibility: ModelCompatibility,
    pub voices: Vec<LocalTtsVoiceOption>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTtsCatalogResponse {
    pub hardware: SystemHardware,
    pub storage_dir: String,
    pub models: Vec<LocalTtsModelInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTtsProgressEvent {
    pub model_id: String,
    /// "starting" | "downloading" | "extracting" | "installing-runtime" | "warming-up" | "done" | "cancelled" | "error"
    pub stage: String,
    pub percent: f64,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTtsAudioResult {
    pub audio_base64: String,
    pub mime_type: &'static str,
    pub model_id: String,
}

struct RunningServers {
    active_model_id: Option<String>,
    llama_child: Option<Child>,
    bridge_child: Option<Child>,
    bridge_port: Option<u16>,
}

impl Default for RunningServers {
    fn default() -> Self {
        Self {
            active_model_id: None,
            llama_child: None,
            bridge_child: None,
            bridge_port: None,
        }
    }
}

pub struct LocalTtsState {
    installing: Mutex<HashSet<String>>,
    cancel_flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
    servers: Mutex<RunningServers>,
}

impl Default for LocalTtsState {
    fn default() -> Self {
        Self {
            installing: Mutex::new(HashSet::new()),
            cancel_flags: Mutex::new(HashMap::new()),
            servers: Mutex::new(RunningServers::default()),
        }
    }
}

pub fn orpheus_voices() -> Vec<LocalTtsVoiceOption> {
    vec![
        LocalTtsVoiceOption { id: "tara", label: "Tara", note: "Warm, conversational female (default)" },
        LocalTtsVoiceOption { id: "leah", label: "Leah", note: "Gentle, natural female" },
        LocalTtsVoiceOption { id: "jess", label: "Jess", note: "Bright, expressive female" },
        LocalTtsVoiceOption { id: "mia", label: "Mia", note: "Clear, calm female" },
        LocalTtsVoiceOption { id: "zoe", label: "Zoe", note: "Lively, young female" },
        LocalTtsVoiceOption { id: "leo", label: "Leo", note: "Warm, steady male" },
        LocalTtsVoiceOption { id: "dan", label: "Dan", note: "Natural, friendly male" },
        LocalTtsVoiceOption { id: "zac", label: "Zac", note: "Deep, expressive male" },
    ]
}

pub fn kokoro_voices() -> Vec<LocalTtsVoiceOption> {
    vec![
        LocalTtsVoiceOption { id: "af_heart", label: "Heart (US)", note: "Female · Grade A narrator" },
        LocalTtsVoiceOption { id: "af_bella", label: "Bella (US)", note: "Female · Warm, Grade A-" },
        LocalTtsVoiceOption { id: "af_nicole", label: "Nicole (US)", note: "Female · Soft, Grade B-" },
        LocalTtsVoiceOption { id: "bf_emma", label: "Emma (UK)", note: "Female · British, Grade B-" },
        LocalTtsVoiceOption { id: "af_aoede", label: "Aoede (US)", note: "Female · Expressive" },
        LocalTtsVoiceOption { id: "af_kore", label: "Kore (US)", note: "Female · Clear & crisp" },
        LocalTtsVoiceOption { id: "af_sarah", label: "Sarah (US)", note: "Female · Balanced" },
        LocalTtsVoiceOption { id: "am_fenrir", label: "Fenrir (US)", note: "Male · Rich narrator" },
        LocalTtsVoiceOption { id: "am_michael", label: "Michael (US)", note: "Male · Steady & clear" },
        LocalTtsVoiceOption { id: "am_puck", label: "Puck (US)", note: "Male · Lively" },
        LocalTtsVoiceOption { id: "bm_george", label: "George (UK)", note: "Male · British classic" },
        LocalTtsVoiceOption { id: "bm_fable", label: "Fable (UK)", note: "Male · British storytelling" },
        LocalTtsVoiceOption { id: "bf_isabella", label: "Isabella (UK)", note: "Female · British warm" },
        LocalTtsVoiceOption { id: "bm_lewis", label: "Lewis (UK)", note: "Male · British calm" },
    ]
}

fn tts_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("Could not resolve desktop data directory: {err}"))?;
    Ok(base.join("tts"))
}

fn bin_uv_path(root: &Path) -> PathBuf {
    root.join("bin").join("uv.exe")
}

fn bin_llama_dir(root: &Path) -> PathBuf {
    root.join("bin").join("llama")
}

fn bin_llama_server_path(root: &Path) -> PathBuf {
    bin_llama_dir(root).join("llama-server.exe")
}

fn models_dir(root: &Path) -> PathBuf {
    root.join("models")
}

fn orpheus_gguf_path(root: &Path, model_id: &str) -> PathBuf {
    let file = if model_id == MODEL_ORPHEUS_Q8 {
        ORPHEUS_Q8_FILE
    } else {
        ORPHEUS_Q4_FILE
    };
    models_dir(root).join(file)
}

fn orpheus_venv_python(root: &Path) -> PathBuf {
    root.join("runtimes")
        .join("orpheus")
        .join(".venv")
        .join("Scripts")
        .join("python.exe")
}

fn orpheus_bridge_path(root: &Path) -> PathBuf {
    root.join("scripts").join("orpheus_bridge.py")
}

fn orpheus_ready_marker(root: &Path) -> PathBuf {
    root.join("runtimes").join("orpheus").join(".ready")
}

fn f5_venv_python(root: &Path) -> PathBuf {
    root.join("runtimes")
        .join("f5-tts")
        .join(".venv")
        .join("Scripts")
        .join("python.exe")
}

fn f5_bridge_path(root: &Path) -> PathBuf {
    root.join("scripts").join("f5_bridge.py")
}

fn f5_ready_marker(root: &Path) -> PathBuf {
    root.join("runtimes").join("f5-tts").join(".ready")
}

fn dir_size_bytes(path: &Path) -> u64 {
    if !path.exists() {
        return 0;
    }
    if path.is_file() {
        return fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            total += dir_size_bytes(&entry.path());
        }
    }
    total
}

fn is_model_installed(root: &Path, model_id: &str) -> bool {
    match model_id {
        MODEL_ORPHEUS_Q4 | MODEL_ORPHEUS_Q8 => {
            orpheus_gguf_path(root, model_id).is_file()
                && bin_llama_server_path(root).is_file()
                && orpheus_venv_python(root).is_file()
                && orpheus_ready_marker(root).is_file()
        }
        MODEL_F5_TTS => {
            f5_venv_python(root).is_file()
                && f5_bridge_path(root).is_file()
                && f5_ready_marker(root).is_file()
        }
        _ => false,
    }
}

fn model_disk_bytes(root: &Path, model_id: &str) -> u64 {
    match model_id {
        MODEL_ORPHEUS_Q4 | MODEL_ORPHEUS_Q8 => dir_size_bytes(&orpheus_gguf_path(root, model_id)),
        MODEL_F5_TTS => dir_size_bytes(&root.join("runtimes").join("f5-tts")),
        _ => 0,
    }
}

pub fn build_catalog_response(
    root: &Path,
    hw: SystemHardware,
    installing: &HashSet<String>,
    active_running_model: Option<&str>,
) -> LocalTtsCatalogResponse {
    let models = vec![
        LocalTtsModelInfo {
            id: MODEL_KOKORO,
            name: "Kokoro-82M",
            subtitle: "Fast built-in neural voice (WebGPU / CPU). Ideal everyday narrator.",
            size_label: "~92 MB",
            required_disk_gb: 0.4,
            license: "Apache 2.0",
            runtime: "builtin",
            supports_emotion_tags: false,
            supports_voice_clone: false,
            installed: false, // Frontend reads CacheStorage status directly
            installing: false,
            running: false,
            disk_bytes: 0,
            compatibility: score_model_compatibility(MODEL_KOKORO, 0.4, &hw),
            voices: kokoro_voices(),
        },
        LocalTtsModelInfo {
            id: MODEL_ORPHEUS_Q4,
            name: "Orpheus TTS 3B (Q4_K_M)",
            subtitle: "Expressive Llama 3B voice with deep emotions (<laugh>, <sigh>, <gasp>).",
            size_label: "~2.3 GB",
            required_disk_gb: 3.0,
            license: "Apache 2.0",
            runtime: "orpheus",
            supports_emotion_tags: true,
            supports_voice_clone: false,
            installed: is_model_installed(root, MODEL_ORPHEUS_Q4),
            installing: installing.contains(MODEL_ORPHEUS_Q4),
            running: active_running_model == Some(MODEL_ORPHEUS_Q4),
            disk_bytes: model_disk_bytes(root, MODEL_ORPHEUS_Q4),
            compatibility: score_model_compatibility(MODEL_ORPHEUS_Q4, 3.0, &hw),
            voices: orpheus_voices(),
        },
        LocalTtsModelInfo {
            id: MODEL_ORPHEUS_Q8,
            name: "Orpheus TTS 3B (Q8_0)",
            subtitle: "Higher-precision 8-bit Orpheus for richest prosody and emotional nuance.",
            size_label: "~3.8 GB",
            required_disk_gb: 4.5,
            license: "Apache 2.0",
            runtime: "orpheus",
            supports_emotion_tags: true,
            supports_voice_clone: false,
            installed: is_model_installed(root, MODEL_ORPHEUS_Q8),
            installing: installing.contains(MODEL_ORPHEUS_Q8),
            running: active_running_model == Some(MODEL_ORPHEUS_Q8),
            disk_bytes: model_disk_bytes(root, MODEL_ORPHEUS_Q8),
            compatibility: score_model_compatibility(MODEL_ORPHEUS_Q8, 4.5, &hw),
            voices: orpheus_voices(),
        },
        LocalTtsModelInfo {
            id: MODEL_F5_TTS,
            name: "F5-TTS",
            subtitle: "Zero-shot voice & emotion cloning from any 3–10s reference audio clip.",
            size_label: "~2.0–3.5 GB",
            required_disk_gb: 4.5,
            license: "Non-commercial weights",
            runtime: "f5-tts",
            supports_emotion_tags: false,
            supports_voice_clone: true,
            installed: is_model_installed(root, MODEL_F5_TTS),
            installing: installing.contains(MODEL_F5_TTS),
            running: active_running_model == Some(MODEL_F5_TTS),
            disk_bytes: model_disk_bytes(root, MODEL_F5_TTS),
            compatibility: score_model_compatibility(MODEL_F5_TTS, 4.5, &hw),
            voices: vec![],
        },
    ];

    LocalTtsCatalogResponse {
        hardware: hw,
        storage_dir: root.to_string_lossy().to_string(),
        models,
    }
}

pub fn get_local_tts_catalog_inner(
    app: &AppHandle,
    state: &LocalTtsState,
) -> Result<LocalTtsCatalogResponse, String> {
    let root = tts_root_dir(app)?;
    let hw = detect_system_hardware(&root);
    let installing = state
        .installing
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let active_model = state
        .servers
        .lock()
        .ok()
        .and_then(|g| g.active_model_id.clone());
    Ok(build_catalog_response(
        &root,
        hw,
        &installing,
        active_model.as_deref(),
    ))
}

fn emit_progress(
    app: &AppHandle,
    model_id: &str,
    stage: &str,
    percent: f64,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    message: impl Into<String>,
) {
    let _ = app.emit(
        EVENT_LOCAL_TTS_PROGRESS,
        LocalTtsProgressEvent {
            model_id: model_id.to_string(),
            stage: stage.to_string(),
            percent: percent.clamp(0.0, 100.0),
            downloaded_bytes,
            total_bytes,
            message: message.into(),
        },
    );
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("marginalia-desktop")
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|err| format!("Failed to initialize HTTP client: {err}"))
}

async fn download_file_with_progress(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    expected_bytes: Option<u64>,
    app: &AppHandle,
    model_id: &str,
    cancel: &AtomicBool,
    label: &str,
    pct_start: f64,
    pct_end: f64,
) -> Result<u64, String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("Cancelled".to_string());
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create download folder: {err}"))?;
    }

    let part_path = dest.with_extension(format!(
        "{}.part",
        dest.extension().and_then(|e| e.to_str()).unwrap_or("tmp")
    ));

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|err| format!("Failed to download {label}: {err}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download of {label} failed (HTTP {})", resp.status()));
    }

    let total = resp.content_length().or(expected_bytes);
    let mut file = File::create(&part_path)
        .map_err(|err| format!("Failed to create temporary file for {label}: {err}"))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    while let Some(chunk_res) = stream.next().await {
        if cancel.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            return Err("Cancelled".to_string());
        }
        let chunk = chunk_res.map_err(|err| format!("Network error downloading {label}: {err}"))?;
        file.write_all(&chunk)
            .map_err(|err| format!("Disk write error for {label}: {err}"))?;
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            let ratio = total
                .filter(|&t| t > 0)
                .map(|t| (downloaded as f64 / t as f64).clamp(0.0, 1.0))
                .unwrap_or(0.0);
            let pct = pct_start + (pct_end - pct_start) * ratio;
            emit_progress(
                app,
                model_id,
                "downloading",
                pct,
                downloaded,
                total,
                match total {
                    Some(t) => format!(
                        "{label}: {:.1} MB / {:.1} MB",
                        downloaded as f64 / (1024.0 * 1024.0),
                        t as f64 / (1024.0 * 1024.0)
                    ),
                    None => format!(
                        "{label}: {:.1} MB",
                        downloaded as f64 / (1024.0 * 1024.0)
                    ),
                },
            );
        }
    }

    file.flush()
        .map_err(|err| format!("Failed to flush {label}: {err}"))?;
    drop(file);

    if let Some(exp) = expected_bytes {
        if downloaded < exp.saturating_sub(1024 * 1024) {
            let _ = fs::remove_file(&part_path);
            return Err(format!("Incomplete download for {label} ({downloaded} / {exp} bytes)"));
        }
    }

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&part_path, dest)
        .map_err(|err| format!("Failed to finalize {label}: {err}"))?;

    emit_progress(app, model_id, "downloading", pct_end, downloaded, total, format!("{label} downloaded"));
    Ok(downloaded)
}

/// Safely extracts a ZIP archive into `dest_dir`, rejecting path traversal entries.
pub fn safe_extract_zip(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dest_dir)
        .map_err(|err| format!("Failed to create extract directory: {err}"))?;
    let file = File::open(zip_path).map_err(|err| format!("Failed to open archive: {err}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|err| format!("Invalid zip archive: {err}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|err| format!("Failed to read zip entry {i}: {err}"))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = dest_dir.join(rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&out_path)
                .map_err(|err| format!("Failed to create directory during extract: {err}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|err| format!("Failed to create parent directory: {err}"))?;
            }
            let mut out_file = File::create(&out_path)
                .map_err(|err| format!("Failed to extract file: {err}"))?;
            io::copy(&mut entry, &mut out_file)
                .map_err(|err| format!("Failed writing extracted file: {err}"))?;
        }
    }
    Ok(())
}

fn find_file_recursive(dir: &Path, target_name: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.eq_ignore_ascii_case(target_name) {
                    return Some(path);
                }
            }
        } else if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, target_name) {
                return Some(found);
            }
        }
    }
    None
}

#[derive(Deserialize)]
struct GhRelease {
    assets: Vec<GhAsset>,
}

#[derive(Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

async fn resolve_uv_download(client: &reqwest::Client) -> Result<(String, u64), String> {
    let release: GhRelease = client
        .get("https://api.github.com/repos/astral-sh/uv/releases/latest")
        .send()
        .await
        .map_err(|err| format!("Failed to query uv release: {err}"))?
        .json()
        .await
        .map_err(|err| format!("Invalid uv release metadata: {err}"))?;

    release
        .assets
        .into_iter()
        .find(|a| a.name == "uv-x86_64-pc-windows-msvc.zip")
        .map(|a| (a.browser_download_url, a.size))
        .ok_or_else(|| "Could not find Windows x64 uv release asset".to_string())
}

async fn resolve_llama_download(
    client: &reqwest::Client,
    prefer_vulkan: bool,
) -> Result<(String, String, u64), String> {
    let releases: Vec<GhRelease> = client
        .get("https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15")
        .send()
        .await
        .map_err(|err| format!("Failed to query llama.cpp releases: {err}"))?
        .json()
        .await
        .map_err(|err| format!("Invalid llama.cpp release metadata: {err}"))?;

    let pattern = if prefer_vulkan {
        "win-vulkan-x64.zip"
    } else {
        "win-cpu-x64.zip"
    };

    for rel in &releases {
        if let Some(asset) = rel.assets.iter().find(|a| a.name.ends_with(pattern)) {
            return Ok((asset.name.clone(), asset.browser_download_url.clone(), asset.size));
        }
    }
    if prefer_vulkan {
        for rel in &releases {
            if let Some(asset) = rel.assets.iter().find(|a| a.name.ends_with("win-cpu-x64.zip")) {
                return Ok((asset.name.clone(), asset.browser_download_url.clone(), asset.size));
            }
        }
    }
    Err("Could not find a Windows x64 llama.cpp release asset".to_string())
}

fn hidden_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn tail_chars(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        trimmed.chars().skip(count - max_chars).collect()
    }
}

fn run_checked(mut cmd: Command, context: &str) -> Result<(), String> {
    let output = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|err| format!("{context}: failed to run command: {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail = if !stderr.trim().is_empty() {
            tail_chars(&stderr, 650)
        } else {
            tail_chars(&stdout, 650)
        };
        return Err(format!("{context} failed: {detail}"));
    }
    Ok(())
}

async fn ensure_uv_installed(
    client: &reqwest::Client,
    root: &Path,
    app: &AppHandle,
    model_id: &str,
    cancel: &AtomicBool,
    pct_start: f64,
    pct_end: f64,
) -> Result<PathBuf, String> {
    let uv_path = bin_uv_path(root);
    if uv_path.is_file() {
        return Ok(uv_path);
    }

    let (url, size) = resolve_uv_download(client).await?;
    let zip_path = root.join("tmp").join("uv.zip");
    download_file_with_progress(
        client,
        &url,
        &zip_path,
        Some(size),
        app,
        model_id,
        cancel,
        "Python runtime manager (uv)",
        pct_start,
        pct_end - 1.0,
    )
    .await?;

    emit_progress(app, model_id, "extracting", pct_end, 0, None, "Extracting uv…");
    let extract_dir = root.join("tmp").join("uv_extract");
    let _ = fs::remove_dir_all(&extract_dir);
    safe_extract_zip(&zip_path, &extract_dir)?;

    let found = find_file_recursive(&extract_dir, "uv.exe")
        .ok_or_else(|| "uv.exe not found inside archive".to_string())?;
    if let Some(parent) = uv_path.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("Failed creating bin dir: {err}"))?;
    }
    fs::copy(&found, &uv_path).map_err(|err| format!("Failed installing uv.exe: {err}"))?;
    let _ = fs::remove_dir_all(&extract_dir);
    let _ = fs::remove_file(&zip_path);
    Ok(uv_path)
}

async fn ensure_llama_installed(
    client: &reqwest::Client,
    root: &Path,
    prefer_vulkan: bool,
    app: &AppHandle,
    model_id: &str,
    cancel: &AtomicBool,
    pct_start: f64,
    pct_end: f64,
) -> Result<PathBuf, String> {
    let exe_path = bin_llama_server_path(root);
    if exe_path.is_file() {
        return Ok(exe_path);
    }

    let (name, url, size) = resolve_llama_download(client, prefer_vulkan).await?;
    let zip_path = root.join("tmp").join(&name);
    download_file_with_progress(
        client,
        &url,
        &zip_path,
        Some(size),
        app,
        model_id,
        cancel,
        "llama.cpp inference engine",
        pct_start,
        pct_end - 1.0,
    )
    .await?;

    emit_progress(app, model_id, "extracting", pct_end, 0, None, "Extracting llama.cpp…");
    let extract_dir = bin_llama_dir(root);
    let _ = fs::remove_dir_all(&extract_dir);
    safe_extract_zip(&zip_path, &extract_dir)?;
    let _ = fs::remove_file(&zip_path);

    if exe_path.is_file() {
        Ok(exe_path)
    } else if let Some(found) = find_file_recursive(&extract_dir, "llama-server.exe") {
        // Move sibling files next to bin/llama if nested in a subfolder
        if let Some(parent) = found.parent() {
            if parent != extract_dir {
                for entry in fs::read_dir(parent).map_err(|e| format!("{e}"))?.flatten() {
                    let target = extract_dir.join(entry.file_name());
                    let _ = fs::rename(entry.path(), target);
                }
            }
        }
        Ok(exe_path)
    } else {
        Err("llama-server.exe not found inside archive".to_string())
    }
}

fn write_bridge_scripts(root: &Path) -> Result<(), String> {
    let dir = root.join("scripts");
    fs::create_dir_all(&dir).map_err(|err| format!("Failed creating scripts dir: {err}"))?;
    fs::write(orpheus_bridge_path(root), ORPHEUS_BRIDGE_SCRIPT)
        .map_err(|err| format!("Failed writing orpheus_bridge.py: {err}"))?;
    fs::write(f5_bridge_path(root), F5_BRIDGE_SCRIPT)
        .map_err(|err| format!("Failed writing f5_bridge.py: {err}"))?;
    Ok(())
}

pub async fn install_local_tts_model_inner(
    app: AppHandle,
    state: tauri::State<'_, LocalTtsState>,
    model_id: String,
) -> Result<(), String> {
    if model_id != MODEL_ORPHEUS_Q4 && model_id != MODEL_ORPHEUS_Q8 && model_id != MODEL_F5_TTS {
        return Err(format!("Unsupported local TTS model: {model_id}"));
    }

    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut installing = state
            .installing
            .lock()
            .map_err(|_| "Installer state lock error".to_string())?;
        if installing.contains(&model_id) {
            return Err("This model is already installing.".to_string());
        }
        installing.insert(model_id.clone());
    }
    if let Ok(mut flags) = state.cancel_flags.lock() {
        flags.insert(model_id.clone(), cancel.clone());
    }

    let result = run_install_pipeline(&app, &model_id, &cancel).await;

    if let Ok(mut installing) = state.installing.lock() {
        installing.remove(&model_id);
    }
    if let Ok(mut flags) = state.cancel_flags.lock() {
        flags.remove(&model_id);
    }

    match &result {
        Ok(()) => emit_progress(&app, &model_id, "done", 100.0, 0, None, "Installed and ready"),
        Err(msg) if msg == "Cancelled" => {
            emit_progress(&app, &model_id, "cancelled", 0.0, 0, None, "Installation cancelled")
        }
        Err(msg) => emit_progress(&app, &model_id, "error", 0.0, 0, None, msg.clone()),
    }

    result
}

async fn run_install_pipeline(
    app: &AppHandle,
    model_id: &str,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let root = tts_root_dir(app)?;
    let hw = detect_system_hardware(&root);
    write_bridge_scripts(&root)?;
    let client = build_http_client()?;

    emit_progress(app, model_id, "starting", 1.0, 0, None, "Preparing installation…");

    match model_id {
        MODEL_ORPHEUS_Q4 | MODEL_ORPHEUS_Q8 => {
            let (url, expected_bytes, label) = if model_id == MODEL_ORPHEUS_Q8 {
                (ORPHEUS_Q8_URL, ORPHEUS_Q8_BYTES, "Orpheus 3B Q8_0 model")
            } else {
                (ORPHEUS_Q4_URL, ORPHEUS_Q4_BYTES, "Orpheus 3B Q4_K_M model")
            };

            let gguf_dest = orpheus_gguf_path(&root, model_id);
            if !gguf_dest.is_file() {
                download_file_with_progress(
                    &client,
                    url,
                    &gguf_dest,
                    Some(expected_bytes),
                    app,
                    model_id,
                    cancel,
                    label,
                    2.0,
                    68.0,
                )
                .await?;
            }

            ensure_llama_installed(
                &client,
                &root,
                hw.has_discrete_gpu,
                app,
                model_id,
                cancel,
                68.0,
                76.0,
            )
            .await?;

            let uv = ensure_uv_installed(&client, &root, app, model_id, cancel, 76.0, 80.0).await?;

            if cancel.load(Ordering::SeqCst) {
                return Err("Cancelled".to_string());
            }

            if !orpheus_ready_marker(&root).is_file() {
                let venv_dir = root.join("runtimes").join("orpheus").join(".venv");
                let python_exe = orpheus_venv_python(&root);
                emit_progress(
                    app,
                    model_id,
                    "installing-runtime",
                    82.0,
                    0,
                    None,
                    "Setting up Python environment for SNAC audio decoder…",
                );

                let root_clone = root.clone();
                let uv_clone = uv.clone();
                tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
                    if !python_exe.is_file() {
                        let mut cmd = hidden_command(&uv_clone);
                        cmd.args(["venv", "--python", "3.11", venv_dir.to_str().unwrap_or("")]);
                        run_checked(cmd, "Creating Orpheus environment")?;
                    }
                    let mut cmd = hidden_command(&uv_clone);
                    cmd.args([
                        "pip",
                        "install",
                        "--python",
                        python_exe.to_str().unwrap_or(""),
                        "torch",
                        "numpy",
                        "snac",
                        "--index-url",
                        "https://download.pytorch.org/whl/cpu",
                        "--extra-index-url",
                        "https://pypi.org/simple",
                    ]);
                    run_checked(cmd, "Installing SNAC decoder dependencies")?;

                    let mut warm = hidden_command(&python_exe);
                    warm.args([
                        orpheus_bridge_path(&root_clone).to_str().unwrap_or(""),
                        "--warmup",
                    ]);
                    run_checked(warm, "Downloading SNAC 24kHz audio decoder")?;

                    fs::write(orpheus_ready_marker(&root_clone), b"ok")
                        .map_err(|err| format!("Failed writing ready marker: {err}"))?;
                    Ok(())
                })
                .await
                .map_err(|err| format!("Orpheus runtime task failed: {err}"))??;
            }
            Ok(())
        }
        MODEL_F5_TTS => {
            let uv = ensure_uv_installed(&client, &root, app, model_id, cancel, 2.0, 12.0).await?;
            if cancel.load(Ordering::SeqCst) {
                return Err("Cancelled".to_string());
            }

            let is_nvidia_cuda = hw.has_discrete_gpu && hw.gpu_vendor == "nvidia" && hw.gpu_vram_gb >= 3.5;
            let venv_dir = root.join("runtimes").join("f5-tts").join(".venv");
            let python_exe = f5_venv_python(&root);
            let root_clone = root.clone();
            let app_clone = app.clone();
            let model_owned = model_id.to_string();

            emit_progress(
                app,
                model_id,
                "installing-runtime",
                20.0,
                0,
                None,
                if is_nvidia_cuda {
                    "Installing F5-TTS with NVIDIA CUDA PyTorch (this may take several minutes)…"
                } else {
                    "Installing F5-TTS (CPU PyTorch — this may take several minutes)…"
                },
            );

            tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
                if !python_exe.is_file() {
                    let mut cmd = hidden_command(&uv);
                    cmd.args(["venv", "--python", "3.11", venv_dir.to_str().unwrap_or("")]);
                    run_checked(cmd, "Creating F5-TTS environment")?;
                }
                emit_progress(
                    &app_clone,
                    &model_owned,
                    "installing-runtime",
                    45.0,
                    0,
                    None,
                    "Installing PyTorch & F5-TTS packages…",
                );
                let torch_index = if is_nvidia_cuda {
                    "https://download.pytorch.org/whl/cu124"
                } else {
                    "https://download.pytorch.org/whl/cpu"
                };
                let mut cmd = hidden_command(&uv);
                cmd.args([
                    "pip",
                    "install",
                    "--python",
                    python_exe.to_str().unwrap_or(""),
                    "torch",
                    "torchaudio",
                    "--index-url",
                    torch_index,
                ]);
                run_checked(cmd, "Installing PyTorch")?;

                let mut cmd2 = hidden_command(&uv);
                cmd2.args([
                    "pip",
                    "install",
                    "--python",
                    python_exe.to_str().unwrap_or(""),
                    "f5-tts",
                ]);
                run_checked(cmd2, "Installing F5-TTS")?;

                emit_progress(
                    &app_clone,
                    &model_owned,
                    "warming-up",
                    82.0,
                    0,
                    None,
                    "Downloading F5-TTS voice model weights…",
                );
                let mut warm = hidden_command(&python_exe);
                warm.args([
                    f5_bridge_path(&root_clone).to_str().unwrap_or(""),
                    "--warmup",
                ]);
                run_checked(warm, "Downloading F5-TTS weights")?;

                fs::write(f5_ready_marker(&root_clone), b"ok")
                    .map_err(|err| format!("Failed writing F5-TTS ready marker: {err}"))?;
                Ok(())
            })
            .await
            .map_err(|err| format!("F5-TTS install task failed: {err}"))??;
            Ok(())
        }
        _ => Err(format!("Unsupported model: {model_id}")),
    }
}

pub fn cancel_local_tts_install_inner(state: &LocalTtsState, model_id: &str) {
    if let Ok(flags) = state.cancel_flags.lock() {
        if let Some(flag) = flags.get(model_id) {
            flag.store(true, Ordering::SeqCst);
        }
    }
}

fn pick_free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|err| format!("Could not bind local TTS port: {err}"))?;
    let port = listener
        .local_addr()
        .map_err(|err| format!("Could not read local TTS port: {err}"))?
        .port();
    drop(listener);
    Ok(port)
}

pub fn stop_all_servers(state: &LocalTtsState) {
    if let Ok(mut servers) = state.servers.lock() {
        if let Some(mut child) = servers.bridge_child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(mut child) = servers.llama_child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        servers.active_model_id = None;
        servers.bridge_port = None;
    }
}

pub fn uninstall_local_tts_model_inner(
    app: &AppHandle,
    state: &LocalTtsState,
    model_id: &str,
) -> Result<(), String> {
    let should_stop = state
        .servers
        .lock()
        .ok()
        .map(|s| s.active_model_id.as_deref() == Some(model_id))
        .unwrap_or(false);
    if should_stop {
        stop_all_servers(state);
    }

    let root = tts_root_dir(app)?;
    match model_id {
        MODEL_ORPHEUS_Q4 | MODEL_ORPHEUS_Q8 => {
            let gguf = orpheus_gguf_path(&root, model_id);
            if gguf.exists() {
                fs::remove_file(&gguf)
                    .map_err(|err| format!("Failed removing model file: {err}"))?;
            }
            let other = if model_id == MODEL_ORPHEUS_Q4 {
                MODEL_ORPHEUS_Q8
            } else {
                MODEL_ORPHEUS_Q4
            };
            if !orpheus_gguf_path(&root, other).is_file() {
                let _ = fs::remove_dir_all(root.join("runtimes").join("orpheus"));
                let _ = fs::remove_dir_all(bin_llama_dir(&root));
            }
        }
        MODEL_F5_TTS => {
            let dir = root.join("runtimes").join("f5-tts");
            if dir.exists() {
                fs::remove_dir_all(&dir)
                    .map_err(|err| format!("Failed removing F5-TTS runtime: {err}"))?;
            }
        }
        _ => return Err(format!("Cannot uninstall built-in model {model_id}")),
    }
    Ok(())
}

async fn wait_for_health(client: &reqwest::Client, url: &str, timeout: Duration) -> Result<(), String> {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if let Ok(resp) = client.get(url).send().await {
            if resp.status().is_success() {
                return Ok(());
            }
        }
        tokio::time::sleep(Duration::from_millis(350)).await;
    }
    Err(format!("Local TTS server did not become ready in time ({url})"))
}

async fn ensure_server_running(
    app: &AppHandle,
    state: &LocalTtsState,
    model_id: &str,
) -> Result<u16, String> {
    let root = tts_root_dir(app)?;
    if !is_model_installed(&root, model_id) {
        return Err("Model is not installed yet. Install it in Settings → Voice & Audio.".to_string());
    }
    write_bridge_scripts(&root)?;

    let client = build_http_client()?;

    // Check if the requested server is already running and healthy
    let existing_port = state.servers.lock().ok().and_then(|s| {
        if s.active_model_id.as_deref() == Some(model_id) {
            s.bridge_port
        } else {
            None
        }
    });
    if let Some(port) = existing_port {
        if client
            .get(format!("http://127.0.0.1:{port}/health"))
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false)
        {
            return Ok(port);
        }
    }

    stop_all_servers(state);

    match model_id {
        MODEL_ORPHEUS_Q4 | MODEL_ORPHEUS_Q8 => {
            let llama_port = pick_free_port()?;
            let bridge_port = pick_free_port()?;
            let gguf = orpheus_gguf_path(&root, model_id);
            let hw = detect_system_hardware(&root);
            let ngl = if hw.has_discrete_gpu { "99" } else { "0" };

            let mut llama_cmd = hidden_command(bin_llama_server_path(&root));
            llama_cmd
                .args([
                    "-m",
                    gguf.to_str().unwrap_or(""),
                    "-c",
                    "2048",
                    "-ngl",
                    ngl,
                    "--host",
                    "127.0.0.1",
                    "--port",
                    &llama_port.to_string(),
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let llama_child = llama_cmd
                .spawn()
                .map_err(|err| format!("Failed launching llama-server: {err}"))?;

            let mut bridge_cmd = hidden_command(orpheus_venv_python(&root));
            bridge_cmd
                .args([
                    orpheus_bridge_path(&root).to_str().unwrap_or(""),
                    "--port",
                    &bridge_port.to_string(),
                    "--llama-url",
                    &format!("http://127.0.0.1:{llama_port}"),
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let bridge_child = bridge_cmd
                .spawn()
                .map_err(|err| format!("Failed launching Orpheus bridge: {err}"))?;

            if let Ok(mut servers) = state.servers.lock() {
                servers.active_model_id = Some(model_id.to_string());
                servers.llama_child = Some(llama_child);
                servers.bridge_child = Some(bridge_child);
                servers.bridge_port = Some(bridge_port);
            }

            wait_for_health(
                &client,
                &format!("http://127.0.0.1:{llama_port}/health"),
                Duration::from_secs(90),
            )
            .await?;
            wait_for_health(
                &client,
                &format!("http://127.0.0.1:{bridge_port}/health"),
                Duration::from_secs(90),
            )
            .await?;

            Ok(bridge_port)
        }
        MODEL_F5_TTS => {
            let bridge_port = pick_free_port()?;
            let mut bridge_cmd = hidden_command(f5_venv_python(&root));
            bridge_cmd
                .args([
                    f5_bridge_path(&root).to_str().unwrap_or(""),
                    "--port",
                    &bridge_port.to_string(),
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let bridge_child = bridge_cmd
                .spawn()
                .map_err(|err| format!("Failed launching F5-TTS bridge: {err}"))?;

            if let Ok(mut servers) = state.servers.lock() {
                servers.active_model_id = Some(model_id.to_string());
                servers.llama_child = None;
                servers.bridge_child = Some(bridge_child);
                servers.bridge_port = Some(bridge_port);
            }

            wait_for_health(
                &client,
                &format!("http://127.0.0.1:{bridge_port}/health"),
                Duration::from_secs(120),
            )
            .await?;

            Ok(bridge_port)
        }
        _ => Err(format!("Unsupported local server model: {model_id}")),
    }
}

pub async fn synthesize_local_tts_inner(
    app: AppHandle,
    state: tauri::State<'_, LocalTtsState>,
    model_id: String,
    text: String,
    voice: Option<String>,
    ref_audio_path: Option<String>,
    ref_text: Option<String>,
) -> Result<LocalTtsAudioResult, String> {
    let clean = text.trim();
    if clean.is_empty() {
        return Err("Cannot synthesize empty text".to_string());
    }
    let port = ensure_server_running(&app, &state, &model_id).await?;
    let client = build_http_client()?;

    let payload = serde_json::json!({
        "text": clean,
        "voice": voice.unwrap_or_else(|| "tara".to_string()),
        "refAudioPath": ref_audio_path,
        "refText": ref_text,
    });

    let resp = client
        .post(format!("http://127.0.0.1:{port}/synthesize"))
        .json(&payload)
        .timeout(Duration::from_secs(180))
        .send()
        .await
        .map_err(|err| format!("Local TTS synthesis request failed: {err}"))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Local TTS synthesis failed: {body}"));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|err| format!("Failed reading synthesized WAV: {err}"))?;

    Ok(LocalTtsAudioResult {
        audio_base64: BASE64_STANDARD.encode(&bytes),
        mime_type: "audio/wav",
        model_id,
    })
}

#[cfg(target_os = "windows")]
pub fn pick_reference_audio_native() -> Result<Option<String>, String> {
    use windows::core::w;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, SIGDN_FILESYSPATH,
    };

    unsafe {
        let init_hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = init_hr.is_ok();

        let outcome = (|| -> Result<Option<String>, String> {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
                    .map_err(|err| format!("Failed to open audio picker: {err}"))?;
            let opts = dialog
                .GetOptions()
                .map_err(|err| format!("Failed to read dialog options: {err}"))?;
            dialog
                .SetOptions(opts | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST)
                .map_err(|err| format!("Failed to configure audio picker: {err}"))?;
            let filters = [COMDLG_FILTERSPEC {
                pszName: w!("Audio samples (*.wav;*.mp3;*.flac;*.m4a)"),
                pszSpec: w!("*.wav;*.mp3;*.flac;*.m4a"),
            }];
            let _ = dialog.SetFileTypes(&filters);
            let _ = dialog.SetTitle(w!("Select Reference Voice Sample (3–10 seconds)"));

            if dialog.Show(None).is_err() {
                return Ok(None);
            }
            let item = dialog
                .GetResult()
                .map_err(|err| format!("Failed to read selected file: {err}"))?;
            let pwstr = item
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(|err| format!("Failed to read file path: {err}"))?;
            let path = pwstr.to_string().map_err(|err| format!("Invalid path: {err}"));
            CoTaskMemFree(Some(pwstr.as_ptr() as *const _));
            Ok(Some(path?))
        })();

        if should_uninit {
            CoUninitialize();
        }
        outcome
    }
}

#[cfg(not(target_os = "windows"))]
pub fn pick_reference_audio_native() -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_catalog_with_all_four_models_and_compatibility_badges() {
        let hw = SystemHardware {
            cpu_name: "Ryzen 7".to_string(),
            cpu_cores: 16,
            total_ram_gb: 32.0,
            available_ram_gb: 20.0,
            gpu_name: Some("NVIDIA GeForce RTX 4070".to_string()),
            gpu_vendor: "nvidia".to_string(),
            gpu_vram_gb: 12.0,
            free_disk_gb: 100.0,
            has_discrete_gpu: true,
        };
        let root = std::env::temp_dir().join("marginalia_catalog_nonexistent");
        let resp = build_catalog_response(&root, hw, &HashSet::new(), None);
        assert_eq!(resp.models.len(), 4);
        assert_eq!(resp.models[0].id, MODEL_KOKORO);
        assert_eq!(resp.models[1].id, MODEL_ORPHEUS_Q4);
        assert_eq!(resp.models[2].id, MODEL_ORPHEUS_Q8);
        assert_eq!(resp.models[3].id, MODEL_F5_TTS);
        assert!(resp.models[1].supports_emotion_tags);
        assert!(resp.models[3].supports_voice_clone);
        assert_eq!(resp.models[1].compatibility.badge, "Recommended");
    }

    #[test]
    fn safe_extract_zip_rejects_missing_file() {
        let missing = std::env::temp_dir().join("marginalia_missing_archive.zip");
        let dest = std::env::temp_dir().join("marginalia_extract_dest");
        assert!(safe_extract_zip(&missing, &dest).is_err());
    }

    #[test]
    fn orpheus_and_f5_bridges_include_torch_jit_script_compat_shim() {
        assert!(ORPHEUS_BRIDGE_SCRIPT.contains("hasattr(torch.jit, \"script\")"));
        assert!(F5_BRIDGE_SCRIPT.contains("hasattr(torch.jit, \"script\")"));
        assert_eq!(tail_chars("abcdef", 3), "def");
        assert_eq!(tail_chars("hi", 10), "hi");
    }
}
