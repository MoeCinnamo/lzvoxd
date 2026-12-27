# Decisions

## Target Statically Linked Single Executable with Co-Located `config.json`
*DEC 05 — 2026-12-27* <a id="dec05"></a>

### Context
Deployments must be droppable onto any host with the same OS and CPU architecture without installing Node.js or `node_modules`, and UPX compression must not break runtime behavior.

### Options Considered
- **Require system Node.js + `node_modules`** — simple during development, but breaks single-binary portability.
- **Node.js SEA (Single Executable Application) targeting Node > 22 (recommended 26) on Alpine/musl** — produces a portable single executable, reads `config.json` from `path.dirname(process.execPath)`, and stays compatible with UPX when compressing the base binary before blob injection.

### Decision
Target a statically linked single executable reading `config.json` from the executable's own directory (`config_ResolveExecDir`), using Node.js > 22 (recommended 26). Optional `BUILD_SEA=1` in `scripts/build.sh` prepares the SEA build step.

### Implications
For UPX compression of Node.js SEA binaries, compress the base binary before injecting the SEA blob rather than after. Native C++ addons remain prohibited so musl static linking stays clean.

---

## Use `ffmpeg` Subprocess Bridge for Opus Framing
*DEC 04 — 2026-12-27* <a id="dec04"></a>

### Context
XiaoZhi devices exchange binary Opus audio frames over WebSocket, and `lzvoxd` must stay cleanly compatible with Alpine Linux (`musl libc`) and Windows without brittle native build toolchains.

### Options Considered
- **Native Node.js Opus bindings (`@discordjs/opus`, `node-opus`)** — low per-packet overhead, but frequent C++ compilation failures on `musl libc` and newer Node.js versions.
- **`ffmpeg` subprocess bridge** — tiny per-utterance overhead, zero native npm addons, and works everywhere `ffmpeg` is available.

### Decision
Use an `ffmpeg` subprocess bridge inside `internal/audio` with a pure-JS Ogg/Opus packet parser/muxer.

### Implications
Requires `ffmpeg` on `PATH` (or configured via `FFMPEG_PATH`). The boundary is isolated in `internal/audio`, so swapping to an in-process WASM/native encoder later will not affect session or protocol code.

---

## Prefer OpenVINO NPU -> GPU -> CPU with Smart Fallback
*DEC 03 — 2026-12-27* <a id="dec03"></a>

### Context
Target machines vary widely: some have Intel NPUs (OpenVINO) or GPUs, while Alpine containers and minimal setups are CPU-only.

### Options Considered
- **Hard-fail on missing requested hardware** — explicit, but breaks bring-up on CPU-only environments.
- **Ordered fallback (`NPU (OpenVINO) -> GPU -> CPU`)** — uses accelerators when available while guaranteeing the server still starts.

### Decision
Support user-selectable `HARDWARE_MODE` (`auto | npu | gpu | cpu`) with automatic fallback along `NPU (OpenVINO) -> GPU -> CPU` and explicit `[WARN] ` logs when falling back.

### Implications
Both `internal/hardware` and `scripts/ai_worker/hardware.py` keep fallback logic predictable and non-fatal.

---

## Use Go-Style Directory Layout with `pkg_Func` Naming in Node.js ESM
*DEC 02 — 2026-12-27* <a id="dec02"></a>

### Context
We wanted clear package boundaries and Go-like visibility rules without introducing a TypeScript build step.

### Options Considered
- **Standard JS/TS class-heavy layout** — familiar to JS devs, but adds compile steps or invites name collisions and deep coupling.
- **Go-style `cmd/` + `internal/` layout with Node.js ESM and `pkg_Func` naming** — zero compile step, explicit ownership, and Go-like export visibility (`pkg_Exported` vs `pkg_internal`).

### Decision
Adopt native Node.js ESM (`"type": "module"`), Go-style `cmd/` and `internal/` directories, lowercase package names, and `pkg_Func` naming.

### Implications
Slightly more verbose function names, offset by crystal-clear module boundaries and zero build overhead.

---

## Adopt Dual-Process Architecture (Node.js + Local Python AI Worker)
*DEC 01 — 2026-12-27* <a id="dec01"></a>

### Context
`lzvoxd` prioritizes Alpine Linux / `musl libc` compatibility in the Node.js server while running `FunASR`, `OpenVINO`, and `Piper TTS` locally for Chinese, English, and Japanese.

### Options Considered
- **Single-process Node.js with native bindings** — fewer processes, but lacks mature `musl`-safe bindings for FunASR and OpenVINO.
- **Dual-process (Node.js protocol server + local Python HTTP AI worker)** — isolates heavy ML dependencies behind `/health`, `/asr`, and `/tts`.

### Decision
Use a low-coupling dual-process design: Node.js handles the XiaoZhi protocol, MCP, OpenAI-compatible LLM streaming, and CLI; a local Python worker handles FunASR, Piper TTS (default voice: `xiao_ya`), and OpenVINO hardware probing.

### Implications
Adds a small localhost HTTP hop and requires Python only when running local speech models. Protocol tests can run completely independently of the AI worker.
