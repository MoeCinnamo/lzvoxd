# 音频、AI 客户端与本机 Python Worker

涵盖 `internal/audio/audio.js`、`internal/asr/asr.js`、`internal/tts/tts.js`、`internal/llm/llm.js`、`internal/hardware/hardware.js` 及 `pkg/ai_worker/{worker.py,hardware.py,requirements.txt}`。

## 1. 音频桥接（`internal/audio/audio.js`）

导出：`audio_ExtractOggOpusPackets`、`audio_EncodeOpusFrames`、`audio_WrapOpusFramesToOgg`、`audio_DecodeOpusFramesToWav`。

`[musl-compat]`：采用 `ffmpeg` 子进程桥接而非原生 libopus C++ 插件，保证 Alpine Linux（`musl libc`）与 Windows 无需编译原生依赖。

- **编码（`audio_EncodeOpusFrames`）**：
  - 支持 WAV（默认）或裸 `s16le` PCM 输入。
  - 调用 `ffmpeg`：`-ac 1 -ar <sampleRate> -c:a libopus -application voip -frame_duration <frameDurationMs> -b:a 32k -f ogg pipe:1`。
  - 通过 `audio_ExtractOggOpusPackets` 解析 Ogg 容器，跳过 `OpusHead` 与 `OpusTags`，返回裸 Opus 帧数组。
- **解码（`audio_DecodeOpusFramesToWav`）**：
  - 通过 `audio_WrapOpusFramesToOgg` 将裸 Opus 帧封装为最小 Ogg/Opus 容器（vendor `"lzvoxd"`，serial `0x585a4931`，标准 Ogg CRC32）。
  - 调用 `ffmpeg`：`-f ogg -i pipe:0 -ac 1 -ar 16000 -f wav pipe:1`，输出供 FunASR 使用的 16 kHz 单声道 WAV。

## 2. ASR 与 TTS HTTP 客户端

### ASR（`internal/asr/asr.js`）

- `asr_Transcribe(wavBuffer, config, signal)` 请求 `POST ${aiWorkerUrl}/asr`，默认超时 **30 秒**：
  ```json
  {
    "audio_b64": "<base64 WAV>",
    "language": "auto",
    "model": "iic/SenseVoiceSmall",
    "hardware_mode": "auto"
  }
  ```
- 返回 `{ text, language, device }`；非 2xx 响应时抛错（附最多 200 字符响应体）。

### TTS（`internal/tts/tts.js`）

- `tts_Synthesize(text, config, signal)` 请求 `POST ${aiWorkerUrl}/tts`，默认超时 **30 秒**：
  ```json
  {
    "text": "...",
    "voice": "xiao_ya",
    "language": "zh",
    "sample_rate": 24000
  }
  ```
- 读取原始 WAV 字节并解析 `X-Sample-Rate`、`X-Voice` 响应头（缺失时回退配置值）；非 2xx 时抛错。

## 3. OpenAI 兼容大模型客户端（`internal/llm/llm.js`）

导出：`llm_SplitSentences`、`llm_ChatStream`。

- **按句切分（`llm_SplitSentences`）**：按 `/[。！？!?；;\n]+|(?<=\.)\s+/` 切分流式文本，让中文、日文与英文回复按句尽快进入 TTS 合成以降低首字延迟。
- **流式对话（`llm_ChatStream`）**：
  - 请求 `POST ${llmBaseUrl}/chat/completions`（`stream: true`、`model`、`messages`、`temperature`）。
  - 仅在 `llmApiKey` 非空时添加 `Authorization: Bearer <llmApiKey>`。
  - 优先使用传入的 `signal`，否则使用 `AbortSignal.timeout(config.llmTimeoutMs)`（默认 `60000` ms）。
  - 解析 SSE `data:` 行，跳过 `[DONE]` 与异常 JSON 分片，每句及末尾残留非空文本触发 `onSentence`，最终返回完整回复文本。

## 4. 硬件选择（`internal/hardware/hardware.js` 与 `pkg/ai_worker/hardware.py`）

Node.js 与 Python 端使用一致的优先级：`["npu", "gpu", "cpu"]`。

- `hardware_Select(preferred, available)`：
  - 始终将 `"cpu"` 视为可用兜底设备。
  - `preferred === "auto"` 时按 `npu → gpu → cpu` 选择。
  - 显式指定（如 `"npu"`）时优先尝试该设备，不可用时输出 `[WARN] ` 日志并按剩余优先级降级。
- `hardware_ProbeWorker(workerUrl, preferred)`：
  - 以 **2500 ms** 超时请求 `GET ${workerUrl}/health`。
  - 不可达或非 2xx 时输出 `[WARN] ` 并回退 `["cpu"]`（`workerOnline: false`）。
- `detect_available_devices()`（`pkg/ai_worker/hardware.py`）：
  - 尝试导入 `openvino` 并检查 `ov.Core().available_devices` 中是否含 `"NPU"` 与 `"GPU"`。
  - 即使未安装 OpenVINO，也始终包含 `"cpu"`。

## 5. 本机 Python AI Worker（`pkg/ai_worker/worker.py`）

基于 `ThreadingHTTPServer`（默认 `127.0.0.1:27322`）。

### 命令行参数
- `--config <path>`（默认 `<仓库根目录>/config.json`）
- `--host <addr>`（覆盖 `aiWorkerHost`）
- `--port <port>`（覆盖 `aiWorkerPort`）

### 依赖清单（`pkg/ai_worker/requirements.txt`）
- `openvino>=2024.4.0`
- `funasr>=1.1.0`
- `modelscope>=1.18.0`
- `piper-tts>=1.2.0`

### 行为说明
- **`GET /health`**：返回 `{ status, service: "lzvoxd-ai-worker", available_devices, selected_device, fallback, default_voice, languages: ["zh", "en", "ja"] }`。
- **`POST /asr`**：
  - 将 `audio_b64` 解码写入临时 `.wav` 文件（`finally` 中清理）。
  - 懒加载并按 `<model_name>@<device>` 缓存 FunASR `AutoModel` 实例。
  - 当前运行时设备映射（`dev_map`）：`npu -> cpu`、`gpu -> cuda:0`、`cpu -> cpu`。
  - 调用 `model.generate(input=tmp_path, language=lang_arg, use_itn=True)`（`lang_arg` 为 `zh`、`en`、`ja` 或 `auto`）。
- **`POST /tts`**：
  - 空 `text` 返回 `400`。
  - 模型路径解析：优先 `tts.modelPath`，否则查找 `pkg/ai_worker/models/<voice>.onnx`。
  - 通过 `piper` CLI（`tts.piperBin`）执行 `--model <model_path> --output_file <tmp.wav>`，从 stdin 传入 UTF-8 文本。
  - 返回 `200` `audio/wav` 及 `X-Sample-Rate`、`X-Voice` 头；在 `finally` 中删除临时文件。
