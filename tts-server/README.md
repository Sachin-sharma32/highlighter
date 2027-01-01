# Marginalia Local Qwen3-TTS Server

Optional, **on-demand** local emotional voice server for Marginalia's Book Reader powered by **`Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice`** on your NVIDIA GPU.

- **\$0 unlimited** — runs 100% on your local GPU, no API keys or cloud limits.
- **Never runs 24/7** — nothing is registered at Windows startup. Double-click `start-qwen-tts.bat` only when you want emotional narration, and close the window when you're done.
- **Auto power-save** — the model lazy-loads on first play and automatically unloads from GPU VRAM after 15 minutes of inactivity (you can also click **Free VRAM** or `POST /unload`).

## Usage

Double-click **`start-qwen-tts.bat`** (serves `http://127.0.0.1:8008`), then select **Qwen3-TTS (Emotional)** from the Voice button inside any book in Marginalia.

Works with both `http://localhost:5173` and the deployed Vercel dashboard (`https://highlighter-web-gdqs.vercel.app`).
