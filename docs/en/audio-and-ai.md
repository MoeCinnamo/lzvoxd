# Audio, AI Clients & Local Python Worker

Covers `internal/audio/audio.js`, `internal/asr/asr.js`, `internal/tts/tts.js`, `internal/llm/llm.js`, `internal/hardware/hardware.js`, and `pkg/ai_worker/{worker.py,hardware.py,requirements.txt}`.

## 1. Audio Bridge (`internal/audio/audio.js`)

Exports: `audio_ExtractOggOpusPackets`, `audio_EncodeOpusFrames`, `audio_WrapOpusFramesToOgg`, `audio_DecodeOpusFramesToWav`.

`[musl-compat]`: uses an `ffmpeg` subprocess bridge instead of native libopus C++ addons so Alpine Linux (`musl libc`) and Windows require no native npm compilation.

- **Encode (`audio_EncodeOpusFrames`)**:
  - Accepts WAV (default) or raw `s16le` PCM.
  - Runs `ffmpeg` with `-ac 1 -ar <sampleRate> -c:a libopus -application voip -frame_duration <frameDurationMs> -b:a 32k -f ogg pipe:1`.
  - Parses the Ogg container with `audio_ExtractOggOpusPackets`, skipping `OpusHead` and `OpusTags`, returning raw Opus packets.
- **Decode (`audio_DecodeOpusFramesToWav`)**:
  - Wraps raw Opus packets in a minimal Ogg/Opus container via `audio_WrapOpusFramesToOgg` (vendor `"lzvoxd"`, serial `0x585a4931`, standard Ogg CRC32).
  - Runs `ffmpeg` with `-f ogg -i pipe:0 -ac 1 -ar 16000 -f wav pipe:1` to produce 16 kHz mono WAV for FunASR.

## 2. ASR & TTS HTTP Clients

### ASR (`internal/asr/asr.js`)

- `asr_Transcribe(wavBuffer, config, signal)` sends `POST ${aiWorkerUrl}/asr` with a **30 s** default timeout:
  ```json
  {
    "audio_b64": "<base64 WAV>",
    "language": "auto",
    "model": "iic/SenseVoiceSmall",
    "hardware_mode": "auto"
  }
  ```
- Returns `{ text, language, device }`. Throws on non-2xx responses (including up to 200 chars of response body).

### TTS (`internal/tts/tts.js`)

- `tts_Synthesize(text, config, signal)` sends `POST ${aiWorkerUrl}/tts` with a **30 s** default timeout:
  ```json
  {
    "text": "...",
    "voice": "xiao_ya",
    "language": "zh",
    "sample_rate": 24000
  }
  ```
- Reads raw WAV bytes and extracts `X-Sample-Rate` and `X-Voice` headers (falling back to config values). Throws on non-2xx responses.

## 3. OpenAI-Compatible LLM Client (`internal/llm/llm.js`)

Exports: `llm_SplitSentences`, `llm_ChatStream`.

- **Sentence splitting (`llm_SplitSentences`)**: splits accumulated streaming text on `/[。！？!?；;\n]+|(?<=\.)\s+/` so Chinese, Japanese, and English replies begin TTS synthesis on sentence boundaries for lower latency.
- **Streaming (`llm_ChatStream`)**:
  - Sends `POST ${llmBaseUrl}/chat/completions` with `stream: true`, `model`, `messages`, and `temperature`.
  - Adds `Authorization: Bearer <llmApiKey>` only when `llmApiKey` is non-empty.
  - Uses caller `signal` if supplied, otherwise `AbortSignal.timeout(config.llmTimeoutMs)` (default `60000` ms).
  - Parses SSE `data:` lines, skips `[DONE]` and malformed JSON chunks, invokes `onSentence` for each completed sentence and any trailing non-empty text, and returns the full trimmed reply.

## 4. Hardware Selection (`internal/hardware/hardware.js` & `pkg/ai_worker/hardware.py`)

Both Node.js and Python share the same priority order: `["npu", "gpu", "cpu"]`.

- `hardware_Select(preferred, available)`:
  - Always treats `"cpu"` as available as the final fallback.
  - If `preferred` is `"auto"`, tries `npu → gpu → cpu`.
  - If `preferred` is explicit (e.g., `"npu"`), tries that device first, then the remaining devices in priority order, logging `[WARN] ` when falling back.
- `hardware_ProbeWorker(workerUrl, preferred)`:
  - Queries `GET ${workerUrl}/health` with a **2500 ms** timeout.
  - If unreachable or non-2xx, logs `[WARN] ` and falls back to `["cpu"]` with `workerOnline: false`.
- `detect_available_devices()` (`pkg/ai_worker/hardware.py`):
  - Attempts to import `openvino` and inspect `ov.Core().available_devices` for `"NPU"` and `"GPU"`.
  - Always ensures `"cpu"` is included even if OpenVINO is not installed.

## 5. Local Python AI Worker (`pkg/ai_worker/worker.py`)

Runs a `ThreadingHTTPServer` (default `127.0.0.1:27322`).

### CLI Flags
- `--config <path>` (default: `<repo_root>/config.json`)
- `--host <addr>` (overrides `aiWorkerHost`)
- `--port <port>` (overrides `aiWorkerPort`)

### Dependencies (`pkg/ai_worker/requirements.txt`)
- `openvino>=2024.4.0`
- `funasr>=1.1.0`
- `modelscope>=1.18.0`
- `piper-tts>=1.2.0`

### Behavior
- **`GET /health`**: returns `{ status, service: "lzvoxd-ai-worker", available_devices, selected_device, fallback, default_voice, languages: ["zh", "en", "ja"] }`.
- **`POST /asr`**:
  - Base64-decodes `audio_b64` to a temporary `.wav` file (always cleaned up in `finally`).
  - Lazily loads and caches FunASR `AutoModel` instances keyed by `<model_name>@<device>`.
  - Current runtime device mapping (`dev_map`): `npu -> cpu`, `gpu -> cuda:0`, `cpu -> cpu`.
  - Calls `model.generate(input=tmp_path, language=lang_arg, use_itn=True)` where `lang_arg` is `zh`, `en`, `ja`, or `auto`.
- **`POST /tts`**:
  - Rejects empty `text` with `400`.
  - Resolves Piper model path: `tts.modelPath` if set, otherwise `pkg/ai_worker/models/<voice>.onnx`.
  - Invokes the `piper` CLI (`tts.piperBin`) with `--model <model_path> --output_file <tmp.wav>`, passing UTF-8 text on stdin.
  - Returns `200` `audio/wav` with `X-Sample-Rate` and `X-Voice` headers; deletes the temporary WAV file in `finally`.
