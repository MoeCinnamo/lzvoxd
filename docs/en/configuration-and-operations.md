# Configuration, Logging, Testing & Operations

Covers `cmd/server/main.js`, `internal/config/config.js`, `internal/logger/logger.js`, `scripts/build.sh`, `scripts/test.sh`, `tests/`, and `.github/workflows/`.

## 1. CLI Entry Point (`cmd/server/main.js`)

- Calls `config_Load(process.argv.slice(2))`.
- If `--help` or `-h` is passed, prints usage text and exits.
- Starts `app_Run(config)` and registers `SIGINT` / `SIGTERM` handlers calling `app.close()` (closes active session, WebSocket server, HTTP server, and sends `SIGTERM` to any managed AI worker process).
- Fatal startup errors are logged with `[ERROR] ` and exit with code `1`.

## 2. Configuration (`internal/config/config.js`)

Loads JSON from `config.json` and applies CLI flag overrides. **Does not read environment variables.**

### Base Directory Resolution (`config_ResolveExecDir`)
- Packaged standalone executable (where `path.basename(process.execPath)` is neither `node` nor `node.exe`): uses `path.dirname(process.execPath)`.
- Script execution via `node` / `node.exe`: uses `process.cwd()`.

If the default `config.json` is absent, defaults are used silently. If `--config <path>` is passed explicitly and the file does not exist, `config_Load` throws an error.

### `config.json` Keys & CLI Overrides

| JSON Key | Default | CLI Flag | Validation / Notes |
| --- | --- | --- | --- |
| `device.host` | `"0.0.0.0"` | `--host` | Bind address (legacy top-level `host` auto-migrated) |
| `device.port` | `27321` | `--port` | Integer `1..65535` (legacy top-level `port` auto-migrated) |
| `user.host` | `"0.0.0.0"` | — | User backend API bind address |
| `user.port` | `27320` | — | Integer `1..65535`, must differ from `device.port` |
| `wsPath` | `"/xiaozhi/v1/"` | `--ws-path` | Trailing slashes normalized |
| `wsPublicUrl` | `""` | `--ws-url` | Overrides advertised OTA WebSocket URL |
| `authToken` | `""` | `--token` | Optional Bearer token for WS upgrades |
| `protocolVersion` | `1` | — | `1`, `2`, or `3` |
| `timezoneOffset` | `480` | — | Minutes offset returned by OTA `server_time` |
| `hardwareMode` | `"auto"` | `--hardware` | `auto`, `npu`, `gpu`, or `cpu` |
| `aiWorkerAutoStart` | `true` | — | Disabled only when explicitly `false` |
| `pythonBin` | `""` | — | Explicit Python binary; otherwise tries `python3`, `python` |
| `aiWorkerHost` | `"127.0.0.1"` | — | Used when `aiWorkerUrl` is empty |
| `aiWorkerPort` | `27322` | — | Used when `aiWorkerUrl` is empty |
| `aiWorkerUrl` | `""` | `--worker-url` | Defaults to `http://<aiWorkerHost>:<aiWorkerPort>` |
| `asr.language` | `"auto"` | `--lang` | `auto`, `zh`, `en`, or `ja` |
| `asr.model` | `"iic/SenseVoiceSmall"` | — | FunASR model ID |
| `tts.voice` | `"xiao_ya"` | `--voice` | Default Piper voice name |
| `tts.language` | `"zh"` | `--tts-lang` | `zh`, `en`, or `ja` |
| `tts.sampleRate` | `24000` | — | Target TTS sample rate (Hz) |
| `tts.modelPath` | `""` | — | Explicit `.onnx` model path |
| `tts.piperBin` | `"piper"` | — | Piper CLI executable |
| `llm.baseUrl` | `"https://api.openai.com/v1"` | `--llm-base-url` | Trailing slashes stripped |
| `llm.apiKey` | `""` | `--llm-api-key` | Optional Bearer API key |
| `llm.model` | `"gpt-4o-mini"` | `--llm-model` | Model name |
| `llm.systemPrompt` | XiaoZhi default prompt | — | Initial `system` message |
| `llm.timeoutMs` | `60000` | — | Default request timeout (ms) |
| `llm.temperature` | `0.7` | — | Sampling temperature |
| `audio.ffmpegPath` | `"ffmpeg"` | — | `ffmpeg` executable |
| `audio.frameDurationMs` | `60` | — | Opus frame duration (ms) |
| `audio.inputSampleRate` | `16000` | — | Device input sample rate (Hz) |
| `audio.outputSampleRate` | `24000` | — | Device output sample rate (Hz) |

## 3. Logger (`internal/logger/logger.js`)

Exports: `logger_Debug`, `logger_Info`, `logger_Warn`, `logger_Error`.

Format: `<yyyy-MM-dd HH:mm:ss> <PREFIX><message>[ | <detail>]`
- `[DEBUG] `, `[INFO] `, and `[WARN] ` write to `stdout`.
- `[ERROR] ` writes to `stderr`.
- Operational logs are kept in English; `Error` details are formatted using `detail.message`.

## 4. Build, Test & SEA Packaging

On Windows, execute shell scripts via **MSYS2**.

### `scripts/build.sh`
1. Requires Node.js **> 22** (recommended: **26**).
2. Runs `node --check` on `cmd/server/*.js`, `internal/*/*.js`, and `tests/*/*.js`.
3. Runs `py_compile` on `pkg/ai_worker/hardware.py` and `pkg/ai_worker/worker.py` if `python3` or `python` is found (logs `[WARN] ` otherwise).
4. With `BUILD_SEA=1`, writes `build/sea-config.json` targeting `build/lzvoxd.cjs` → `build/sea-prep.blob`. For UPX-safe statically linked executables, compress the base static `node` binary **before** injecting `build/sea-prep.blob` with `postject`.

### `scripts/test.sh`
Uses the Node.js built-in test runner (`node --test`).
- **White-box tests** (co-located with internal packages):
  - `internal/audio/audio.test.js`
  - `internal/config/config.test.js`
  - `internal/hardware/hardware.test.js`
  - `internal/llm/llm.test.js`
  - `internal/protocol/mcp.test.js`
  - `internal/protocol/packet.test.js`
- **Black-box tests** (under `tests/`):
  - `tests/config/config.test.js`
  - `tests/server/server.test.js`
- Creates `build_test/`. With `COVERAGE=1`, writes LCOV coverage to `build_test/coverage/lcov.info`.

## 5. CI/CD Workflows (`.github/workflows/`)

- **`ci.yml`** (on push to `main`, `master`, `feature/**`, `fix/**` and PRs to `main`, `master`):
  - `test-and-coverage` (`ubuntu-latest`, Node `26`, Python `3.12`): `npm ci` → `sh scripts/build.sh` → `COVERAGE=1 sh scripts/test.sh` → archives `build_test/coverage/` as `lzvoxd-coverage-report` (30-day retention).
  - `alpine-musl-compat` (`node:26-alpine` container): `npm ci` → `sh scripts/build.sh` → `sh scripts/test.sh`.
- **`release.yml`** (on push of `v*` tags):
  - Runs build checks and tests with `COVERAGE=1` on `ubuntu-latest`.
  - Packages `lzvoxd-<tag>.tar.gz` (source, scripts, docs, READMEs, config example, package manifests, `DECISIONS.md`) and `lzvoxd-coverage-<tag>.tar.gz`, uploads artifacts, and publishes a GitHub Release.
