# 音声・AI クライアント・ローカル Python Worker

対象：`internal/audio/audio.js`、`internal/asr/asr.js`、`internal/tts/tts.js`、`internal/llm/llm.js`、`internal/hardware/hardware.js`、`pkg/ai_worker/{worker.py,hardware.py,requirements.txt}`。

## 1. 音声ブリッジ（`internal/audio/audio.js`）

エクスポート：`audio_ExtractOggOpusPackets`、`audio_EncodeOpusFrames`、`audio_WrapOpusFramesToOgg`、`audio_DecodeOpusFramesToWav`。

`[musl-compat]`：ネイティブ libopus C++ アドオンではなく `ffmpeg` サブプロセスブリッジを採用し、Alpine Linux（`musl libc`）および Windows でネイティブ npm ビルドを不要にしています。

- **エンコード（`audio_EncodeOpusFrames`）**：
  - WAV（既定）または生 `s16le` PCM を入力として受け付け。
  - `ffmpeg` を `-ac 1 -ar <sampleRate> -c:a libopus -application voip -frame_duration <frameDurationMs> -b:a 32k -f ogg pipe:1` で実行。
  - `audio_ExtractOggOpusPackets` で Ogg から `OpusHead` / `OpusTags` を除外し、生 Opus パケット配列を返却。
- **デコード（`audio_DecodeOpusFramesToWav`）**：
  - `audio_WrapOpusFramesToOgg` で最小 Ogg/Opus コンテナ（vendor `"lzvoxd"`、serial `0x585a4931`、標準 Ogg CRC32）にラップ。
  - `ffmpeg` を `-f ogg -i pipe:0 -ac 1 -ar 16000 -f wav pipe:1` で実行し、FunASR 用 16 kHz モノラル WAV を生成。

## 2. ASR / TTS HTTP クライアント

### ASR（`internal/asr/asr.js`）

- `asr_Transcribe(wavBuffer, config, signal)` は `POST ${aiWorkerUrl}/asr` を既定タイムアウト **30 秒** で呼び出します：
  ```json
  {
    "audio_b64": "<base64 WAV>",
    "language": "auto",
    "model": "iic/SenseVoiceSmall",
    "hardware_mode": "auto"
  }
  ```
- `{ text, language, device }` を返却。非 2xx 時は最大 200 文字のレスポンスボディを含めて例外を送出。

### TTS（`internal/tts/tts.js`）

- `tts_Synthesize(text, config, signal)` は `POST ${aiWorkerUrl}/tts` を既定タイムアウト **30 秒** で呼び出します：
  ```json
  {
    "text": "...",
    "voice": "xiao_ya",
    "language": "zh",
    "sample_rate": 24000
  }
  ```
- 生 WAV バイト列と `X-Sample-Rate` / `X-Voice` ヘッダーを取得（未設定時は設定値へフォールバック）。非 2xx 時は例外を送出。

## 3. OpenAI 互換 LLM クライアント（`internal/llm/llm.js`）

エクスポート：`llm_SplitSentences`、`llm_ChatStream`。

- **文分割（`llm_SplitSentences`）**：`/[。！？!?；;\n]+|(?<=\.)\s+/` でストリーミングテキストを文単位に分割し、中国語・日本語・英語応答の TTS 初回発話遅延を抑えます。
- **ストリーミング（`llm_ChatStream`）**：
  - `POST ${llmBaseUrl}/chat/completions` を `stream: true`, `model`, `messages`, `temperature` 付きで送信。
  - `llmApiKey` が非空の場合のみ `Authorization: Bearer <llmApiKey>` を付与。
  - 呼び出し元の `signal` を優先し、未指定時は `AbortSignal.timeout(config.llmTimeoutMs)`（既定 `60000` ms）。
  - SSE の `data:` 行を解析し、`[DONE]` や不正 JSON をスキップ。各文と末尾残余テキストごとに `onSentence` を呼び、最終応答を返却。

## 4. ハードウェア選択（`internal/hardware/hardware.js` / `pkg/ai_worker/hardware.py`）

Node.js・Python ともに同一の優先順 `["npu", "gpu", "cpu"]` を使用します。

- `hardware_Select(preferred, available)`：
  - 最終フォールバックとして常に `"cpu"` を利用可能とみなします。
  - `"auto"` は `npu → gpu → cpu` の順で選択。
  - 明示指定（例：`"npu"`）が利用不可の場合は `[WARN] ` を出力し、残りの優先順で自動フォールバック。
- `hardware_ProbeWorker(workerUrl, preferred)`：
  - タイムアウト **2500 ms** で `GET ${workerUrl}/health` を照会。
  - 到達不能・非 2xx 時は `[WARN] ` を出力し `["cpu"]`（`workerOnline: false`）へフォールバック。
- `detect_available_devices()`（`pkg/ai_worker/hardware.py`）：
  - `openvino` のインポートを試み、`ov.Core().available_devices` から `"NPU"` と `"GPU"` を検出。
  - OpenVINO 未導入時でも必ず `"cpu"` を含めます。

## 5. ローカル Python AI Worker（`pkg/ai_worker/worker.py`）

`ThreadingHTTPServer` で動作（既定 `127.0.0.1:27322`）。

### CLI オプション
- `--config <path>`（既定：`<リポジトリルート>/config.json`）
- `--host <addr>`（`aiWorkerHost` を上書き）
- `--port <port>`（`aiWorkerPort` を上書き）

### 依存パッケージ（`pkg/ai_worker/requirements.txt`）
- `openvino>=2024.4.0`
- `funasr>=1.1.0`
- `modelscope>=1.18.0`
- `piper-tts>=1.2.0`

### 動作仕様
- **`GET /health`**：`{ status, service: "lzvoxd-ai-worker", available_devices, selected_device, fallback, default_voice, languages: ["zh", "en", "ja"] }` を返却。
- **`POST /asr`**：
  - `audio_b64` を一時 `.wav` ファイルへデコード（`finally` で必ず削除）。
  - FunASR `AutoModel` を `<model_name>@<device>` キーで遅延ロード・キャッシュ。
  - 現在の実行デバイスマップ（`dev_map`）：`npu -> cpu`、`gpu -> cuda:0`、`cpu -> cpu`。
  - `model.generate(input=tmp_path, language=lang_arg, use_itn=True)` を実行（`lang_arg` は `zh` / `en` / `ja` / `auto`）。
- **`POST /tts`**：
  - 空の `text` は `400` を返却。
  - モデル探索：`tts.modelPath` が指定されていれば優先、未指定時は `pkg/ai_worker/models/<voice>.onnx`。
  - `piper` CLI（`tts.piperBin`）を `--model <model_path> --output_file <tmp.wav>` で呼び出し、stdin から UTF-8 テキストを渡す。
  - `200` `audio/wav`（`X-Sample-Rate` / `X-Voice` ヘッダー付き）を返却し、一時ファイルは `finally` で削除。
