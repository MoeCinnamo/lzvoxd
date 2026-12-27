# lzvoxd（智聲）架構與目錄結構

相關文件：
- 協定與會話：[protocol.md](protocol.md)
- 音訊、AI 用戶端與 Python Worker：[audio-and-ai.md](audio-and-ai.md)
- 設定、日誌、測試與維運：[configuration-and-operations.md](configuration-and-operations.md)

## 1. 目錄結構

```text
xiaozhi-server-node/
├── .github/
│   └── workflows/
│       ├── ci.yml                # Ubuntu 建置/測試/覆蓋率 + node:26-alpine musl 檢查
│       └── release.yml           # Tag (v*) 驗證與 GitHub Release 打包
├── AGENTS.md                     # 固化工程規範（英文，禁止修改）
├── DECISIONS.md                  # 架構決策紀錄
├── SECURITY.md                   # 安全性政策
├── README.md                     # 英文 README
├── README_zh-CN.md               # 簡體中文 README
├── README_zh-TW.md               # 繁體中文 README
├── README_ja-JP.md               # 日文 README
├── package.json                  # Node.js ESM 清單（Node > 22，僅相依 ws）
├── config.example.json           # 統一設定範本（複製為 config.json）
├── cmd/
│   └── server/
│       └── main.js               # 命令列進入點，載入設定並呼叫 app_Run
├── internal/
│   ├── app/
│   │   └── app.js                # HTTP 服務、WS 升級驗證與 AI Worker 生命週期管理
│   ├── asr/
│   │   └── asr.js                # 本機 FunASR Worker 用戶端（/asr，中/英/日）
│   ├── audio/
│   │   ├── audio.js              # ffmpeg Opus <-> PCM 橋接與純 JS Ogg/Opus 封包/解包
│   │   └── audio.test.js         # 白盒單元測試
│   ├── config/
│   │   ├── config.js             # config.json（執行檔目錄）+ CLI 參數載入與驗證
│   │   └── config.test.js        # 白盒單元測試
│   ├── hardware/
│   │   ├── hardware.js           # NPU (OpenVINO) -> GPU -> CPU 選擇與降級
│   │   └── hardware.test.js      # 白盒單元測試
│   ├── llm/
│   │   ├── llm.js                # OpenAI 相容 SSE 串流用戶端與按句切分
│   │   └── llm.test.js           # 白盒單元測試
│   ├── logger/
│   │   └── logger.js             # 標準 [DEBUG] / [INFO] / [WARN] / [ERROR] 英文日誌
│   ├── protocol/
│   │   ├── mcp.js                # 雙版本 MCP 用戶端（2026-07-28 / 2024-11-05）
│   │   ├── mcp.test.js           # 白盒單元測試
│   │   ├── ota.js                # HTTP OTA 查詢與自動啟用處理
│   │   ├── packet.js             # 二進位協定 v1 / v2 / v3 封包與解包
│   │   └── packet.test.js        # 白盒單元測試
│   ├── session/
│   │   └── session.js            # 單裝置會話狀態機
│   └── tts/
│       └── tts.js                # 本機 Piper TTS 用戶端（/tts，預設 xiao_ya）
├── docs/
│   ├── en/                       # architecture.md、protocol.md、audio-and-ai.md、configuration-and-operations.md
│   ├── zh-CN/                    # architecture.md、protocol.md、audio-and-ai.md、configuration-and-operations.md
│   ├── zh-TW/                    # architecture.md、protocol.md、audio-and-ai.md、configuration-and-operations.md
│   └── ja-JP/                    # architecture.md、protocol.md、audio-and-ai.md、configuration-and-operations.md
├── pkg/
│   └── ai_worker/
│       ├── __init__.py           # 自 include/ 再匯出公共介面
│       ├── include/
│       │   └── __init__.py       # 對主專案匯出的公共介面
│       ├── internal/
│       │   ├── __init__.py
│       │   ├── hardware.py       # 多廠商 NPU/GPU/CPU 偵測與索引選擇
│       │   ├── hardware_test.py  # 白盒單元測試
│       │   └── worker.py         # 主程式託管的本機 HTTP Worker（/health、/asr、/tts）
│       ├── tests/
│       │   └── worker_test.py    # 透過 include/ 的黑盒測試
│       ├── scripts/
│       │   └── test.sh           # 獨立測試與覆蓋率腳本
│       └── requirements.txt      # Python Worker 相依清單
├── scripts/
│   ├── build.sh                  # 統一編譯檢查與 SEA 設定腳本（Windows 使用 MSYS2）
│   └── test.sh                   # 統一白盒/黑盒測試腳本（Windows 使用 MSYS2）
└── tests/
    ├── config/
    │   └── config.test.js        # 黑盒設定測試
    └── server/
        └── server.test.js        # 黑盒 HTTP OTA 與 WebSocket 測試
```

產生目錄（不提交至版本庫）：
- `build/` — Node.js SEA 設定與打包產物（`BUILD_SEA=1`）。
- `build_test/` — 測試輸出與覆蓋率報告（`COVERAGE=1` 時產生 `build_test/coverage/lcov.info`）。

## 2. 端點清單

### 主伺服器（`internal/app/app.js`，預設 `0.0.0.0:27321`）

| 路徑 | 方法 / 協定 | 說明 |
| --- | --- | --- |
| `/health` | `GET` (HTTP) | 回傳 `status`、`service`、目前 `hardware`、`workerOnline` 與 `voice`。 |
| `/xiaozhi/ota`、`/xiaozhi/ota/` | `GET` / `POST` (HTTP) | `GET` 回傳存活狀態；`POST` 回傳 `websocket`（`url`、`token`、`version`）、`server_time` 與 `firmware`（省略 `mqtt` 讓裝置使用 WebSocket）。 |
| `/xiaozhi/ota/activate` | `POST` (HTTP) | 單裝置本機模式立即自動啟用（`device_id: 1`）。 |
| `/xiaozhi/v1/`（可透過 `wsPath` 設定） | WebSocket | 單裝置語音與 MCP 通道；設定 `authToken` 時檢查 `Authorization: Bearer <authToken>`，新連線會取代舊會話。 |

### 本機 AI Worker（`pkg/ai_worker/internal/worker.py`，預設 `127.0.0.1:27322`）

| 路徑 | 方法 | 說明 |
| --- | --- | --- |
| `/health` | `GET` | 回傳 `available_devices`、`selected_device`、`fallback`、`default_voice` 與支援語言（`zh`、`en`、`ja`）。 |
| `/asr` | `POST` | 接收 `{ audio_b64, language, model, hardware_mode }`，呼叫 FunASR 回傳 `{ text, language, device }`。 |
| `/tts` | `POST` | 接收 `{ text, voice, language, sample_rate }`，呼叫 Piper TTS CLI 回傳 `audio/wav` 及 `X-Sample-Rate`、`X-Voice` 標頭。 |

## 3. 託管 AI Worker 生命週期

當 `aiWorkerAutoStart` 不為 `false` 時（`internal/app/app.js`）：
1. 先偵測 `${aiWorkerUrl}/health`（逾時 800 ms），若已上線則直接重用。
2. 優先於 `config.baseDir` 下尋找 `pkg/ai_worker/worker.py`，否則回退至倉庫根目錄。
3. 使用 `config.pythonBin`（若有設定），否則依序嘗試 `python3`、`python`，啟動 `worker.py --config <configPath> --host <workerHost> --port <workerPort>`。
4. 轉發子程序 stdout/stderr，並輪詢 `/health` 最多 5 秒。
5. 主服務收到 `SIGINT` / `SIGTERM` 優雅關閉時，向託管的 Worker 傳送 `SIGTERM`。

Piper TTS 模型路徑解析順序：優先使用 `tts.modelPath`，否則尋找 `pkg/ai_worker/models/<voice>.onnx`。

## 4. 資料流與二進位封包格式

1. **OTA 探索**：裝置請求 `POST /xiaozhi/ota/` → `ota_HandleRequest` 回傳 WebSocket 位址（優先 `wsPublicUrl`，否則由 `Host` + `wsPath` 組合）、選用 Token、協定版本與 `server_time`。
2. **WebSocket 握手**：裝置連線 `wsPath` 並送出 `hello`（可協商 `version` `1 | 2 | 3`）→ 伺服端回覆 `hello`（含 `session_id` 與 `audio_params`：`opus`、`audio.outputSampleRate`、單聲道、`audio.frameDurationMs`）。
3. **選用 MCP 預熱**：若 `hello.features.mcp` 為真，`mcp_Warmup` 送出 `server/discover`（`2026-07-28`）；收到 `-32601` 錯誤時降級至 `initialize`（`2024-11-05`），再分頁取得 `tools/list`（最多 10 頁）。
4. **單輪語音對話**：
   - 收到 `listen`（`state: "start"`）時取消目前輸出並緩衝二進位 Opus 幀（`state: "detect"` 記錄喚醒詞）。
   - 二進位協定幀（`internal/protocol/packet.js`）：
     - `v1`：裸 Opus 負載。
     - `v2`：16 位元組標頭（`uint16` version、`uint16` type、`uint32` reserved、`uint32` timestamp、`uint32` payload size）+ 負載。
     - `v3`：4 位元組標頭（`uint8` type、`uint8` reserved、`uint16` payload size）+ 負載。
   - 收到 `listen`（`state: "stop"`）後，`internal/audio` 將裸 Opus 幀封裝為最小 Ogg/Opus 容器（含 CRC32），透過 `ffmpeg` 解碼為 16 kHz 單聲道 WAV 並呼叫 `/asr`（FunASR）。
   - 伺服端下發 `stt` 文字，送出 `llm` 表情（`happy`）與 `tts`（`start`），串流請求 `POST ${llm.baseUrl}/chat/completions`。
   - `llm_SplitSentences` 每切出一句即送出 `tts`（`sentence_start`），呼叫 `/tts`（Piper TTS），經 `ffmpeg` 編碼為 Opus 並從 Ogg 擷取裸幀逐幀下發。
   - 未中斷完成時送出 `tts`（`state: "stop"`）。
5. **中斷處理**：收到 `abort`（或新的 `listen` `start`）時立即觸發 `AbortController.abort()` 並停止 TTS 輸出。

## 5. 設定與命令列覆寫

`internal/config/config.js` 從 `config.json` 載入設定並套用 CLI 參數覆寫（不讀取環境變數）：
- **基準目錄解析（`config_ResolveExecDir`）**：
  - 獨立打包執行檔：`path.dirname(process.execPath)`。
  - 以 `node` / `node.exe` 執行腳本：`process.cwd()`。
- **設定驗證（`config_Validate`）**：
  - `port`：整數 `1..65535`
  - `hardwareMode`：`all`（預設）、`auto`，或逗號分隔的 `npu[:N]`、`gpu[:N]`、`cpu[:N]`
  - `asr.language`：`auto | zh | en | ja`
  - `tts.language`：`zh | en | ja`
  - `protocolVersion`：`1 | 2 | 3`
- **`config.json` 主要設定區段**：
  - 伺服器：`host`、`port`、`wsPath`、`wsPublicUrl`、`authToken`、`protocolVersion`、`timezoneOffset`
  - 硬體與 Worker：`hardwareMode`、`aiWorkerAutoStart`、`pythonBin`、`aiWorkerHost`、`aiWorkerPort`、`aiWorkerUrl`
  - `asr`：`language`（`auto`）、`model`（`iic/SenseVoiceSmall`）
  - `tts`：`voice`（`xiao_ya`）、`language`（`zh`）、`sampleRate`（`24000`）、`modelPath`、`piperBin`（`piper`）
  - `llm`：`baseUrl`（`https://api.openai.com/v1`）、`apiKey`、`model`（`gpt-4o-mini`）、`systemPrompt`、`timeoutMs`（`60000`）、`temperature`（`0.7`）
  - `audio`：`ffmpegPath`（`ffmpeg`）、`frameDurationMs`（`60`）、`inputSampleRate`（`16000`）、`outputSampleRate`（`24000`）
- **`config_Load` 支援的 CLI 參數**：
  - `--help` / `-h` 列出的參數：`--config`、`--host`、`--port`、`--hardware`、`--voice`、`--lang`、`--worker-url`
  - 額外支援的參數：`--ws-path`、`--ws-url`、`--token`、`--tts-lang`、`--llm-base-url`、`--llm-api-key`、`--llm-model`

## 6. 硬體降級鏈

當 `hardwareMode` 為 `"auto"`（於 `config.json` 或 `--hardware` 指定）時，選擇順序為：
`NPU (OpenVINO)` → `GPU` → `CPU`

若顯式指定的 `npu` 或 `gpu` 不可用，`internal/hardware/hardware.js` 與 `pkg/ai_worker/hardware.py` 皆會輸出 `[WARN] ` 日誌並依優先序自動降級。

說明：在 `pkg/ai_worker/worker.py` 的 `get_asr_model` 中，FunASR `AutoModel` 的執行裝置目前對應為：`npu -> cpu`、`gpu -> cuda:0`、`cpu -> cpu`。

## 7. 建置、測試、SEA 打包與 CI/CD

- **編譯檢查（`scripts/build.sh`）**：
  - 檢查 Node.js **> 22**（建議 **26**）。
  - 對 `cmd/server/*.js internal/*/*.js tests/*/*.js` 執行 `node --check`。
  - 若有安裝 Python，對 `pkg/ai_worker/hardware.py` 與 `pkg/ai_worker/worker.py` 執行 `py_compile`。
  - 設定 `BUILD_SEA=1` 時產生 `build/sea-config.json`，用於靜態連結 Node.js SEA 單檔打包（使用 UPX 時須**先**壓縮基礎靜態 `node` 執行檔，**再**以 `postject` 注入 `build/sea-prep.blob`）。
- **測試（`scripts/test.sh`）**：
  - 使用 Node.js 內建測試執行器執行白盒測試（`internal/*/*.test.js`）與黑盒測試（`tests/*/*.test.js`）。
  - 建立 `build_test/`；設定 `COVERAGE=1` 時將覆蓋率寫入 `build_test/coverage/lcov.info`。
- **CI/CD**：
  - `.github/workflows/ci.yml`：於 `ubuntu-latest`（Node 26、Python 3.12）執行建置、測試與覆蓋率封存，並於 `node:26-alpine` 容器驗證 musl libc 相容性。
  - `.github/workflows/release.yml`：推送 `v*` 標籤時執行驗證並建立包含原始碼與覆蓋率報告的 GitHub Release。

## 8. Alpine Linux / musl libc 相容性

- 純 Node.js ESM（`"type": "module"`），執行期僅相依 `ws`。
- 避免 glibc 專屬原生 C/C++ 擴充模組；音訊編解碼透過 `ffmpeg` 子程序橋接（`[musl-compat]`）與純 JS Ogg/Opus 封包實作。
- 編譯與測試腳本採用 POSIX `#!/bin/sh`（Windows 下透過 MSYS2 執行）。
