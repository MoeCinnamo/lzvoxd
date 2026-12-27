# lzvoxd

A lightweight, single-device Node.js backend compatible with the [xiaozhi-esp32](https://github.com/78/xiaozhi-esp32) protocol (`HTTP OTA`, `WebSocket v1/v2/v3`, and dual-version `MCP`).

Languages: [English](README.md) | [简体中文](README_zh-CN.md) | [繁體中文](README_zh-TW.md) | [日本語](README_ja-JP.md)

Documentation:
- Architecture & Directory Layout: [docs/en/architecture.md](docs/en/architecture.md)
- User Backend API: [docs/en/user-api.md](docs/en/user-api.md)

## Key Features

- **Protocol compatibility**: `POST /xiaozhi/ota/`, `POST /xiaozhi/ota/activate`, WebSocket JSON control & binary audio (`v1` raw Opus, `v2` timestamped, `v3` lightweight header), dual-version MCP (`2026-07-28` / `2024-11-05`).
- **Local Speech (zh / en / ja)**:
  - ASR: **FunASR** (local Python worker)
  - TTS: **Piper TTS** (default voice: **Xiao Ya**, user-selectable)
- **OpenAI-compatible LLM**: Streaming `/v1/chat/completions` client configured in `config.json` (`llm.baseUrl`, `llm.apiKey`, `llm.model`).
- **Multi-vendor Hardware Selection**:
  - `all` (default): uses **all** available local devices simultaneously (`NPU -> GPU -> CPU`).
  - `auto`: smart fallback to the single highest-priority available device.
  - Explicit / indexed multi-device (e.g. `npu`, `gpu:1`, `npu:0,gpu:1`): exits with an error if any requested device is unavailable.
- **Alpine Linux & musl libc friendly**: Pure Node.js ESM with Go-style module isolation (`pkg_Func` naming).

## Quick Start

### Requirements
- Node.js **> 22** (recommended: **26**, tested on `v26.13.0`)
- `ffmpeg` (for Opus/PCM conversion)
- Python 3.10+ (for the local FunASR / Piper / OpenVINO worker)
- On Windows: **MSYS2** is required to run `scripts/build.sh` and `scripts/test.sh`

### 1. Configure
Copy `config.example.json` to `config.json` and fill in your OpenAI-compatible LLM settings:

```sh
cp config.example.json config.json
```

Key fields in `config.json`:
- `device.host` / `device.port`: HTTP OTA + WebSocket bind address (default `0.0.0.0:27321`; legacy top-level `host`/`port` are auto-migrated on startup)
- `user.host` / `user.port`: Multi-user backend API bind address (default `0.0.0.0:27320`)
- `authToken`: Optional Bearer token for WebSocket handshake
- `llm.baseUrl`: e.g. `https://api.openai.com/v1` or local Ollama/vLLM URL
- `llm.apiKey`: API key for your LLM endpoint
- `llm.model`: Model name (e.g. `gpt-4o-mini`)
- `hardwareMode`: `all` (default), `auto`, or explicit indexed/multi-device list (e.g. `npu`, `gpu:1`, `npu:0,gpu:1`)
- `aiWorkerUrl`: Optional override; auto-derived from `aiWorkerHost` + `aiWorkerPort` (default `http://127.0.0.1:27322`)
- `asr.language`: `auto`, `zh`, `en`, or `ja`
- `tts.voice`: Default `xiao_ya`
- `tts.language`: `zh`, `en`, or `ja`

### 2. Build / Check & Test

```sh
bash scripts/build.sh
bash scripts/test.sh
```

### 3. Start the Server

```sh
node cmd/server/main.js
```

CLI flags override `config.json`:

```sh
node cmd/server/main.js --host 127.0.0.1 --port 27321 --hardware auto --voice xiao_ya --lang zh
```

### 4. Start the Local AI Worker (FunASR + Piper TTS + OpenVINO)

```sh
python -m pip install -r pkg/ai_worker/requirements.txt
sh pkg/ai_worker/scripts/test.sh
python pkg/ai_worker/internal/worker.py
```

## Testing with Xiaozhi-ai.exe

Point the client's OTA URL to `http://127.0.0.1:27321/xiaozhi/ota/` (or WebSocket URL directly to `ws://127.0.0.1:27321/xiaozhi/v1/`).
