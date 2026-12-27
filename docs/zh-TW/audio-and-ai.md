# 音訊、AI 用戶端與本機 Python Worker

涵蓋 `internal/audio/audio.js`、`internal/asr/asr.js`、`internal/tts/tts.js`、`internal/llm/llm.js`、`internal/hardware/hardware.js` 及 `pkg/ai_worker/{worker.py,hardware.py,requirements.txt}`。

## 1. 音訊橋接（`internal/audio/audio.js`）

匯出：`audio_ExtractOggOpusPackets`、`audio_EncodeOpusFrames`、`audio_WrapOpusFramesToOgg`、`audio_DecodeOpusFramesToWav`。

`[musl-compat]`：採用 `ffmpeg` 子程序橋接而非原生 libopus C++ 擴充模組，確保 Alpine Linux（`musl libc`）與 Windows 無須編譯原生相依。

- **編碼（`audio_EncodeOpusFrames`）**：
  - 支援 WAV（預設）或裸 `s16le` PCM 輸入。
  - 呼叫 `ffmpeg`：`-ac 1 -ar <sampleRate> -c:a libopus -application voip -frame_duration <frameDurationMs> -b:a 32k -f ogg pipe:1`。
  - 透過 `audio_ExtractOggOpusPackets` 解析 Ogg 容器，略過 `OpusHead` 與 `OpusTags`，回傳裸 Opus 幀陣列。
- **解碼（`audio_DecodeOpusFramesToWav`）**：
  - 透過 `audio_WrapOpusFramesToOgg` 將裸 Opus 幀封裝為最小 Ogg/Opus 容器（vendor `"lzvoxd"`，serial `0x585a4931`，標準 Ogg CRC32）。
  - 呼叫 `ffmpeg`：`-f ogg -i pipe:0 -ac 1 -ar 16000 -f wav pipe:1`，輸出供 FunASR 使用的 16 kHz 單聲道 WAV。

## 2. ASR 與 TTS HTTP 用戶端

### ASR（`internal/asr/asr.js`）

- `asr_Transcribe(wavBuffer, config, signal)` 請求 `POST ${aiWorkerUrl}/asr`，預設逾時 **30 秒**：
  ```json
  {
    "audio_b64": "<base64 WAV>",
    "language": "auto",
    "model": "iic/SenseVoiceSmall",
    "hardware_mode": "auto"
  }
  ```
- 回傳 `{ text, language, device }`；非 2xx 回應時拋錯（附最多 200 字元回應內容）。

### TTS（`internal/tts/tts.js`）

- `tts_Synthesize(text, config, signal)` 請求 `POST ${aiWorkerUrl}/tts`，預設逾時 **30 秒**：
  ```json
  {
    "text": "...",
    "voice": "xiao_ya",
    "language": "zh",
    "sample_rate": 24000
  }
  ```
- 讀取原始 WAV 位元組並解析 `X-Sample-Rate`、`X-Voice` 標頭（缺失時回退設定值）；非 2xx 時拋錯。

## 3. OpenAI 相容大模型用戶端（`internal/llm/llm.js`）

匯出：`llm_SplitSentences`、`llm_ChatStream`。

- **按句切分（`llm_SplitSentences`）**：依 `/[。！？!?；;\n]+|(?<=\.)\s+/` 切分串流文字，讓中文、日文與英文回覆按句儘快進入 TTS 合成以降低首字延遲。
- **串流對話（`llm_ChatStream`）**：
  - 請求 `POST ${llmBaseUrl}/chat/completions`（`stream: true`、`model`、`messages`、`temperature`）。
  - 僅在 `llmApiKey` 非空時加入 `Authorization: Bearer <llmApiKey>`。
  - 優先使用傳入的 `signal`，否則使用 `AbortSignal.timeout(config.llmTimeoutMs)`（預設 `60000` ms）。
  - 解析 SSE `data:` 行，略過 `[DONE]` 與異常 JSON 片段，每句及末尾殘留非空文字觸發 `onSentence`，最後回傳完整回覆文字。

## 4. 硬體選擇（`internal/hardware/hardware.js` 與 `pkg/ai_worker/hardware.py`）

Node.js 與 Python 端共用相同優先序：`["npu", "gpu", "cpu"]`。

- `hardware_Select(preferred, available)`：
  - 始終將 `"cpu"` 視為可用備援裝置。
  - `preferred === "auto"` 時依 `npu → gpu → cpu` 選擇。
  - 顯式指定（如 `"npu"`）時優先嘗試該裝置，不可用時輸出 `[WARN] ` 日誌並依剩餘優先序降級。
- `hardware_ProbeWorker(workerUrl, preferred)`：
  - 以 **2500 ms** 逾時請求 `GET ${workerUrl}/health`。
  - 無法連線或非 2xx 時輸出 `[WARN] ` 並回退 `["cpu"]`（`workerOnline: false`）。
- `detect_available_devices()`（`pkg/ai_worker/hardware.py`）：
  - 嘗試匯入 `openvino` 並檢查 `ov.Core().available_devices` 中是否含 `"NPU"` 與 `"GPU"`。
  - 即使未安裝 OpenVINO，也始終包含 `"cpu"`。

## 5. 本機 Python AI Worker（`pkg/ai_worker/worker.py`）

基於 `ThreadingHTTPServer`（預設 `127.0.0.1:27322`）。

### 命令列參數
- `--config <path>`（預設 `<倉庫根目錄>/config.json`）
- `--host <addr>`（覆寫 `aiWorkerHost`）
- `--port <port>`（覆寫 `aiWorkerPort`）

### 相依清單（`pkg/ai_worker/requirements.txt`）
- `openvino>=2024.4.0`
- `funasr>=1.1.0`
- `modelscope>=1.18.0`
- `piper-tts>=1.2.0`

### 行為說明
- **`GET /health`**：回傳 `{ status, service: "lzvoxd-ai-worker", available_devices, selected_device, fallback, default_voice, languages: ["zh", "en", "ja"] }`。
- **`POST /asr`**：
  - 將 `audio_b64` 解碼寫入暫存 `.wav` 檔（於 `finally` 中清理）。
  - 延遲載入並依 `<model_name>@<device>` 快取 FunASR `AutoModel` 實例。
  - 目前執行期裝置對應（`dev_map`）：`npu -> cpu`、`gpu -> cuda:0`、`cpu -> cpu`。
  - 呼叫 `model.generate(input=tmp_path, language=lang_arg, use_itn=True)`（`lang_arg` 為 `zh`、`en`、`ja` 或 `auto`）。
- **`POST /tts`**：
  - 空 `text` 回傳 `400`。
  - 模型路徑解析：優先 `tts.modelPath`，否則尋找 `pkg/ai_worker/models/<voice>.onnx`。
  - 透過 `piper` CLI（`tts.piperBin`）執行 `--model <model_path> --output_file <tmp.wav>`，自 stdin 傳入 UTF-8 文字。
  - 回傳 `200` `audio/wav` 及 `X-Sample-Rate`、`X-Voice` 標頭；於 `finally` 中刪除暫存檔。
