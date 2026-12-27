# lzvoxd Architecture & Directory Layout

Related docs:
- Protocol & Session: [protocol.md](protocol.md)
- Audio, AI Clients & Python Worker: [audio-and-ai.md](audio-and-ai.md)
- Configuration, Logging, Testing & Operations: [configuration-and-operations.md](configuration-and-operations.md)

## 1. Directory Layout

```text
xiaozhi-server-node/
├── .github/
│   └── workflows/
│       ├── ci.yml                # Ubuntu build/test/coverage + node:26-alpine musl check
│       └── release.yml           # Tag (v*) verification and GitHub Release packaging
├── AGENTS.md                     # Frozen engineering rules (English)
├── DECISIONS.md                  # Architecture decision records
├── SECURITY.md                   # Security policy
├── README.md                     # English README
├── README_zh-CN.md               # Simplified Chinese README
├── README_zh-TW.md               # Traditional Chinese README
├── README_ja-JP.md               # Japanese README
├── package.json                  # Node.js ESM manifest (Node > 22, only runtime dep: ws)
├── config.example.json           # Unified configuration template (copy to config.json)
├── cmd/
│   └── server/
│       └── main.js               # CLI entry point loading config and calling app_Run
├── internal/
│   ├── app/
│   │   └── app.js                # HTTP server, WS upgrade/auth, and AI worker lifecycle
│   ├── asr/
│   │   └── asr.js                # Local FunASR worker client (/asr, zh / en / ja)
│   ├── audio/
│   │   ├── audio.js              # ffmpeg Opus <-> PCM bridge + pure-JS Ogg/Opus framing
│   │   └── audio.test.js         # White-box unit tests
│   ├── config/
│   │   ├── config.js             # config.json (exec dir) + CLI flag loader & validator
│   │   └── config.test.js        # White-box unit tests
│   ├── hardware/
│   │   ├── hardware.js           # NPU (OpenVINO) -> GPU -> CPU selection & fallback
│   │   └── hardware.test.js      # White-box unit tests
│   ├── llm/
│   │   ├── llm.js                # OpenAI-compatible SSE streaming client & sentence splitter
│   │   └── llm.test.js           # White-box unit tests
│   ├── logger/
│   │   └── logger.js             # Standardized [DEBUG] / [INFO] / [WARN] / [ERROR] English logger
│   ├── protocol/
│   │   ├── mcp.js                # Dual-version MCP client (2026-07-28 / 2024-11-05)
│   │   ├── mcp.test.js           # White-box unit tests
│   │   ├── ota.js                # HTTP OTA query & auto-activate handlers
│   │   ├── packet.js             # Binary protocol v1 / v2 / v3 framing
│   │   └── packet.test.js        # White-box unit tests
│   ├── session/
│   │   └── session.js            # Single-device conversation state machine
│   └── tts/
│       └── tts.js                # Local Piper TTS worker client (/tts, default: xiao_ya)
├── docs/
│   ├── en/                       # architecture.md, protocol.md, audio-and-ai.md, configuration-and-operations.md
│   ├── zh-CN/                    # architecture.md, protocol.md, audio-and-ai.md, configuration-and-operations.md
│   ├── zh-TW/                    # architecture.md, protocol.md, audio-and-ai.md, configuration-and-operations.md
│   └── ja-JP/                    # architecture.md, protocol.md, audio-and-ai.md, configuration-and-operations.md
├── pkg/
│   └── ai_worker/
│       ├── __init__.py           # Re-exports public symbols from include/
│       ├── include/
│       │   └── __init__.py       # Public exports for the main project
│       ├── internal/
│       │   ├── __init__.py
│       │   ├── hardware.py       # Multi-vendor NPU/GPU/CPU probing & indexed selection
│       │   ├── hardware_test.py  # White-box unit tests
│       │   └── worker.py         # Managed local HTTP worker (/health, /asr, /tts)
│       ├── tests/
│       │   └── worker_test.py    # Black-box tests via include/
│       ├── scripts/
│       │   └── test.sh           # Independent test & coverage script
│       └── requirements.txt      # Python worker dependencies
├── scripts/
│   ├── build.sh                  # POSIX syntax/build check & SEA config (MSYS2 on Windows)
│   └── test.sh                   # POSIX white-box/black-box test runner (MSYS2 on Windows)
└── tests/
    ├── config/
    │   └── config.test.js        # Black-box configuration tests
    └── server/
        └── server.test.js        # Black-box HTTP OTA & WebSocket tests
```

Generated directories (not committed):
- `build/` — Node.js SEA config and packaging artifacts (`BUILD_SEA=1`).
- `build_test/` — test outputs and coverage reports (`build_test/coverage/lcov.info` when `COVERAGE=1`).

## 2. Endpoints

### Main Server (`internal/app/app.js`, default `0.0.0.0:27321`)

| Endpoint | Method / Transport | Description |
| --- | --- | --- |
| `/health` | `GET` (HTTP) | Returns `status`, `service`, selected `hardware`, `workerOnline`, and `voice`. |
| `/xiaozhi/ota`, `/xiaozhi/ota/` | `GET` / `POST` (HTTP) | `GET` returns liveness JSON; `POST` returns `websocket` (`url`, `token`, `version`), `server_time`, and `firmware` (omits `mqtt` so devices select WebSocket). |
| `/xiaozhi/ota/activate` | `POST` (HTTP) | Auto-activates immediately in single-device local mode (`device_id: 1`). |
| `/xiaozhi/v1/` (configurable via `wsPath`) | WebSocket | Single-device voice & MCP channel. Checks `Authorization: Bearer <authToken>` when `authToken` is configured; a new connection replaces the previous session. |

### Local AI Worker (`pkg/ai_worker/internal/worker.py`, default `127.0.0.1:27322`)

| Endpoint | Method | Description |
| --- | --- | --- |
| `/health` | `GET` | Reports `available_devices`, `selected_device`, `fallback`, `default_voice`, and supported `languages` (`zh`, `en`, `ja`). |
| `/asr` | `POST` | Accepts JSON `{ audio_b64, language, model, hardware_mode }` and returns `{ text, language, device }` using FunASR. |
| `/tts` | `POST` | Accepts JSON `{ text, voice, language, sample_rate }` and returns `audio/wav` with `X-Sample-Rate` and `X-Voice` headers using Piper TTS CLI. |

## 3. Managed AI Worker Lifecycle

When `aiWorkerAutoStart` is not `false` (`internal/app/app.js`):
1. Probes `${aiWorkerUrl}/health` (800 ms timeout). If already reachable, reuses the running worker.
2. Resolves `pkg/ai_worker/worker.py` relative to `config.baseDir` first, then falls back to the repository root.
3. Spawns `worker.py --config <configPath> --host <workerHost> --port <workerPort>` using `config.pythonBin` if set, otherwise trying `python3` then `python`.
4. Forwards worker stdout/stderr and polls `/health` for up to 5 seconds.
5. Sends `SIGTERM` to the managed worker process during graceful shutdown (`SIGINT` / `SIGTERM`).

For Piper TTS, `worker.py` uses `tts.modelPath` when set, otherwise looks for `pkg/ai_worker/models/<voice>.onnx`.

## 4. Data Flow & Binary Framing

1. **OTA Discovery**: Device calls `POST /xiaozhi/ota/` → `ota_HandleRequest` returns WebSocket URL (`wsPublicUrl` if set, else derived from `Host` + `wsPath`), optional token, protocol version, and `server_time`.
2. **WebSocket Handshake**: Device connects to `wsPath` and sends `hello` (optionally negotiating `version` `1 | 2 | 3`) → server replies `hello` with `session_id` and `audio_params` (`opus`, `audio.outputSampleRate`, 1 channel, `audio.frameDurationMs`).
3. **Optional MCP Warmup**: If `hello.features.mcp` is truthy, `mcp_Warmup` sends `server/discover` (`2026-07-28`); on JSON-RPC error `-32601` it falls back to `initialize` (`2024-11-05`), then paginates `tools/list` (up to 10 pages).
4. **Voice Turn**:
   - On `listen` (`state: "start"`), active output is cancelled and incoming binary Opus frames are buffered (`listen` `state: "detect"` logs wake word events).
   - Binary framing (`internal/protocol/packet.js`):
     - `v1`: raw Opus payload.
     - `v2`: 16-byte header (`uint16` version, `uint16` type, `uint32` reserved, `uint32` timestamp, `uint32` payload size) + payload.
     - `v3`: 4-byte header (`uint8` type, `uint8` reserved, `uint16` payload size) + payload.
   - On `listen` (`state: "stop"`), `internal/audio` wraps raw Opus frames into a minimal Ogg/Opus container (CRC32) and decodes to 16 kHz mono WAV via `ffmpeg`, then calls `/asr` (`FunASR`).
   - Server sends `stt` text, emits `llm` emotion (`happy`) and `tts` (`start`), and streams `POST ${llm.baseUrl}/chat/completions`.
   - Each completed sentence from `llm_SplitSentences` triggers `tts` (`sentence_start`), calls `/tts` (`Piper TTS`), encodes WAV to raw Opus frames via `ffmpeg` (extracting packets from Ogg), and streams binary frames.
   - When streaming completes without abort, server sends `tts` (`state: "stop"`).
5. **Abort / Interrupt**: Receiving `abort` (or a new `listen` `start`) aborts the active `AbortController` and stops TTS output immediately.

## 5. Configuration & CLI Overrides

`internal/config/config.js` loads JSON configuration from `config.json` (no environment variable loader) and applies CLI flag overrides:
- **Base directory (`config_ResolveExecDir`)**:
  - Packaged standalone executable: `path.dirname(process.execPath)`.
  - Running via `node` / `node.exe`: `process.cwd()`.
- **Validation (`config_Validate`)**:
  - `port`: integer `1..65535`
  - `hardwareMode`: `all` (default), `auto`, or comma-separated `npu[:N]`, `gpu[:N]`, `cpu[:N]`
  - `asr.language`: `auto | zh | en | ja`
  - `tts.language`: `zh | en | ja`
  - `protocolVersion`: `1 | 2 | 3`
- **Key `config.json` sections**:
  - Server: `host`, `port`, `wsPath`, `wsPublicUrl`, `authToken`, `protocolVersion`, `timezoneOffset`
  - Hardware & worker: `hardwareMode`, `aiWorkerAutoStart`, `pythonBin`, `aiWorkerHost`, `aiWorkerPort`, `aiWorkerUrl`
  - `asr`: `language` (`auto`), `model` (`iic/SenseVoiceSmall`)
  - `tts`: `voice` (`xiao_ya`), `language` (`zh`), `sampleRate` (`24000`), `modelPath`, `piperBin` (`piper`)
  - `llm`: `baseUrl` (`https://api.openai.com/v1`), `apiKey`, `model` (`gpt-4o-mini`), `systemPrompt`, `timeoutMs` (`60000`), `temperature` (`0.7`)
  - `audio`: `ffmpegPath` (`ffmpeg`), `frameDurationMs` (`60`), `inputSampleRate` (`16000`), `outputSampleRate` (`24000`)
- **CLI flags supported by `config_Load`**:
  - Listed in `--help` / `-h`: `--config`, `--host`, `--port`, `--hardware`, `--voice`, `--lang`, `--worker-url`
  - Additional supported flags: `--ws-path`, `--ws-url`, `--token`, `--tts-lang`, `--llm-base-url`, `--llm-api-key`, `--llm-model`

## 6. Hardware Selection Modes

Priority order: `NPU (OpenVINO)` → `GPU (NVIDIA CUDA / AMD ROCm / Intel XPU / OpenVINO / DirectML)` → `CPU`.

- **`all` (default)**: selects **all** available local devices simultaneously (ordered `npu -> gpu -> cpu`, including indexed devices such as `npu:0`, `gpu:0`, `gpu:1`).
- **`auto`**: smart fallback to the single highest-priority available device.
- **Explicit / indexed** (e.g., `npu`, `gpu:1`, `npu:0,gpu:1`): requires every specified device to be available; otherwise logs `[ERROR] ` and exits immediately.

In `pkg/ai_worker/internal/worker.py`, `worker_getAsrModel` calls `hardware_ResolveFunAsrDevice` to map indexed GPUs safely (`cuda:N` for CUDA/ROCm, `xpu:N` for Intel XPU, `cpu` otherwise).

## 7. Build, Test, SEA Packaging & CI/CD

- **Build / syntax check (`scripts/build.sh`)**:
  - Verifies Node.js **> 22** (recommended: **26**).
  - Runs `node --check` on `cmd/server/*.js internal/*/*.js tests/*/*.js`.
  - Runs `python3`/`python -m py_compile` on `pkg/ai_worker/hardware.py` and `pkg/ai_worker/worker.py` when Python is available.
  - With `BUILD_SEA=1`, generates `build/sea-config.json` for statically linked Node.js Single Executable Applications (compress the base static `node` binary with UPX **before** injecting `build/sea-prep.blob` via `postject`).
- **Tests (`scripts/test.sh`)**:
  - Runs Go-style white-box tests (`internal/*/*.test.js`) and black-box tests (`tests/*/*.test.js`) using Node's built-in test runner.
  - Creates `build_test/`; with `COVERAGE=1`, writes LCOV coverage to `build_test/coverage/lcov.info`.
- **CI/CD**:
  - `.github/workflows/ci.yml`: runs build, tests, and coverage archive upload on `ubuntu-latest` (Node 26, Python 3.12), plus an Alpine `musl libc` check inside `node:26-alpine`.
  - `.github/workflows/release.yml`: on `v*` tags, verifies build/tests with coverage and creates a GitHub Release with source and coverage tarballs.

## 8. Alpine Linux / musl libc Compatibility

- Pure JavaScript ESM (`"type": "module"`); `ws` is the only runtime npm dependency.
- No glibc-only native C/C++ addons; Opus/PCM transcoding runs through an `ffmpeg` subprocess bridge (`[musl-compat]`) with pure-JS Ogg/Opus framing.
- Build and test scripts use POSIX `#!/bin/sh` (executed via MSYS2 on Windows).
