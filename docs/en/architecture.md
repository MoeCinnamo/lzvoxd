# lzvoxd Architecture & Directory Layout

## 1. Directory Layout (Go-Style)

```text
xiaozhi-server-node/
├── AGENTS.md                 # Frozen engineering rules (English)
├── DECISIONS.md              # Architecture decision records
├── README.md                 # English README
├── README_zh-CN.md           # Simplified Chinese README
├── README_zh-TW.md           # Traditional Chinese README
├── README_ja-JP.md           # Japanese README
├── package.json              # Node.js ESM manifest (minimal dependencies)
├── config.example.json       # Unified configuration template (copy to config.json)
├── cmd/
│   └── server/
│       └── main.js           # CLI entry point calling app_Run
├── internal/
│   ├── app/
│   │   └── app.js            # HTTP OTA + WebSocket server lifecycle
│   ├── asr/
│   │   └── asr.js            # Local FunASR worker client (zh / en / ja)
│   ├── audio/
│   │   └── audio.js          # Opus <-> PCM bridge via ffmpeg
│   ├── config/
│   │   └── config.js         # Env / JSON / CLI config loader & validator
│   ├── hardware/
│   │   └── hardware.js       # NPU (OpenVINO) -> GPU -> CPU selection & fallback
│   ├── llm/
│   │   └── llm.js            # OpenAI-compatible streaming chat client
│   ├── logger/
│   │   └── logger.js         # Standardized [INFO] / [WARN] / [ERROR] logger
│   ├── protocol/
│   │   ├── mcp.js            # Dual-version MCP (2026-07-28 / 2024-11-05)
│   │   ├── ota.js            # HTTP OTA query & activate handlers
│   │   └── packet.js         # Binary protocol v1 / v2 / v3 framing
│   ├── session/
│   │   └── session.js        # Single-device conversation state machine
│   └── tts/
│       └── tts.js            # Local Piper TTS worker client (default: Xiao Ya)
├── docs/
│   ├── en/architecture.md
│   ├── zh-CN/architecture.md
│   ├── zh-TW/architecture.md
│   └── ja-JP/architecture.md
├── pkg/
│   └── ai_worker/
│       ├── hardware.py       # OpenVINO NPU -> GPU -> CPU probing & fallback
│       ├── requirements.txt  # Python worker dependencies
│       └── worker.py         # Managed local HTTP worker (/health, /asr, /tts)
├── scripts/
│   ├── build.sh              # Unified POSIX build/check script (MSYS2 on Windows)
│   └── test.sh               # Unified POSIX test script (MSYS2 on Windows)
└── tests/                    # Node.js built-in test runner unit tests
```

## 2. Data Flow

1. **OTA Discovery**: Device calls `POST /xiaozhi/ota/` → `ota_HandleRequest` returns WebSocket URL, optional token, binary version, and `server_time`.
2. **WebSocket Handshake**: Device connects to `/xiaozhi/v1/`, sends `hello` → server replies `hello` with `session_id` and `audio_params`.
3. **Optional MCP Warmup**: Server sends `server/discover` (`2026-07-28`), falling back to legacy `initialize` (`2024-11-05`) on `-32601`, then fetches `tools/list`.
4. **Voice Turn**:
   - Device sends `listen` (`start`) and binary Opus frames (`v1`, `v2`, or `v3`).
   - On `listen` (`stop`), server decodes Opus to PCM and calls local FunASR (`/asr`).
   - Server sends `stt` text to the device, streams OpenAI-compatible LLM completion (`/v1/chat/completions`), splits sentences, synthesizes each sentence with local Piper TTS (`/tts`, default voice `xiao_ya`), encodes to Opus frames, and streams `tts` (`start` → `sentence_start` → binary frames → `stop`).
5. **Abort / Interrupt**: Device sends `abort` → active LLM/TTS turn is cancelled immediately.

## 3. Hardware Fallback Chain

Preferred order when `HARDWARE_MODE=auto`:
`NPU (OpenVINO)` → `GPU` → `CPU`

If the user explicitly requests `npu` or `gpu` and it is unavailable, the worker logs `[WARN] ` and falls back to the next available device so the service remains usable.

## 4. Alpine Linux / musl libc Compatibility

- Uses pure JavaScript ESM (`ws` is the only runtime npm dependency; all other modules use Node.js built-ins).
- Avoids glibc-only native addons; audio transcoding uses `ffmpeg`.
- Build and test scripts use POSIX `#!/bin/sh` (`scripts/build.sh`, `scripts/test.sh`).
