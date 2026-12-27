# 設定、日誌、測試與維運

涵蓋 `cmd/server/main.js`、`internal/config/config.js`、`internal/logger/logger.js`、`scripts/build.sh`、`scripts/test.sh`、`tests/` 與 `.github/workflows/`。

## 1. CLI 進入點（`cmd/server/main.js`）

- 呼叫 `config_Load(process.argv.slice(2))`。
- 若傳入 `--help` 或 `-h`，印出使用說明並結束。
- 啟動 `app_Run(config)`，並註冊 `SIGINT` / `SIGTERM` 處理函式呼叫 `app.close()`（關閉活躍會話、WebSocket 服務、HTTP 服務，並向託管 AI Worker 傳送 `SIGTERM`）。
- 啟動致命錯誤以 `[ERROR] ` 記錄並以結束碼 `1` 退出。

## 2. 設定管理（`internal/config/config.js`）

僅從 `config.json` 讀取並套用 CLI 參數覆寫，**不讀取環境變數**。

### 基準目錄解析（`config_ResolveExecDir`）
- 獨立打包執行檔（`path.basename(process.execPath)` 非 `node`/`node.exe`）：回傳 `path.dirname(process.execPath)`。
- 透過 `node`/`node.exe` 執行腳本：回傳 `process.cwd()`。

預設 `config.json` 不存在時靜默使用預設值；若顯式傳入 `--config <path>` 且檔案不存在則拋錯。

### `config.json` 設定項與 CLI 參數

| JSON 鍵 | 預設值 | CLI 參數 | 驗證 / 說明 |
| --- | --- | --- | --- |
| `host` | `"0.0.0.0"` | `--host` | 監聽位址 |
| `port` | `27321` | `--port` | 整數 `1..65535` |
| `wsPath` | `"/xiaozhi/v1/"` | `--ws-path` | 自動移除結尾多餘 `/` |
| `wsPublicUrl` | `""` | `--ws-url` | 覆寫 OTA 回傳的 WebSocket URL |
| `authToken` | `""` | `--token` | 選用 WS Bearer 驗證 Token |
| `protocolVersion` | `1` | — | `1`、`2` 或 `3` |
| `timezoneOffset` | `480` | — | OTA `server_time` 時區偏移（分鐘） |
| `hardwareMode` | `"auto"` | `--hardware` | `auto`、`npu`、`gpu`、`cpu` |
| `aiWorkerAutoStart` | `true` | — | 僅在顯式設為 `false` 時關閉 |
| `pythonBin` | `""` | — | 指定 Python 執行檔；為空時依序嘗試 `python3`、`python` |
| `aiWorkerHost` | `"127.0.0.1"` | — | `aiWorkerUrl` 為空時使用 |
| `aiWorkerPort` | `27322` | — | `aiWorkerUrl` 為空時使用 |
| `aiWorkerUrl` | `""` | `--worker-url` | 預設 `http://<aiWorkerHost>:<aiWorkerPort>` |
| `asr.language` | `"auto"` | `--lang` | `auto`、`zh`、`en`、`ja` |
| `asr.model` | `"iic/SenseVoiceSmall"` | — | FunASR 模型識別 |
| `tts.voice` | `"xiao_ya"` | `--voice` | 預設 Piper 音色 |
| `tts.language` | `"zh"` | `--tts-lang` | `zh`、`en`、`ja` |
| `tts.sampleRate` | `24000` | — | 目標 TTS 取樣率（Hz） |
| `tts.modelPath` | `""` | — | 顯式 `.onnx` 模型路徑 |
| `tts.piperBin` | `"piper"` | — | Piper CLI 執行檔 |
| `llm.baseUrl` | `"https://api.openai.com/v1"` | `--llm-base-url` | 自動移除結尾 `/` |
| `llm.apiKey` | `""` | `--llm-api-key` | 選用 Bearer API Key |
| `llm.model` | `"gpt-4o-mini"` | `--llm-model` | 模型名稱 |
| `llm.systemPrompt` | XiaoZhi 預設提示詞 | — | 初始 `system` 訊息 |
| `llm.timeoutMs` | `60000` | — | 預設請求逾時（ms） |
| `llm.temperature` | `0.7` | — | 取樣溫度 |
| `audio.ffmpegPath` | `"ffmpeg"` | — | `ffmpeg` 執行檔 |
| `audio.frameDurationMs` | `60` | — | Opus 幀時長（ms） |
| `audio.inputSampleRate` | `16000` | — | 輸入取樣率（Hz） |
| `audio.outputSampleRate` | `24000` | — | 輸出取樣率（Hz） |

## 3. 日誌（`internal/logger/logger.js`）

匯出：`logger_Debug`、`logger_Info`、`logger_Warn`、`logger_Error`。

格式：`<yyyy-MM-dd HH:mm:ss> <前綴><訊息>[ | <詳情>]`
- `[DEBUG] `、`[INFO] ` 與 `[WARN] ` 輸出至 `stdout`。
- `[ERROR] ` 輸出至 `stderr`。
- 維運日誌統一使用英文；`Error` 物件輸出 `detail.message`。

## 4. 建置、測試與 SEA 打包

Windows 下需透過 **MSYS2** 執行 shell 腳本。

### `scripts/build.sh`
1. 要求 Node.js **> 22**（建議 **26**）。
2. 對 `cmd/server/*.js`、`internal/*/*.js`、`tests/*/*.js` 執行 `node --check`。
3. 若有 `python3`/`python`，對 `pkg/ai_worker/hardware.py` 與 `pkg/ai_worker/worker.py` 執行 `py_compile`（否則輸出 `[WARN] `）。
4. 設定 `BUILD_SEA=1` 時產生 `build/sea-config.json`（`build/lzvoxd.cjs` → `build/sea-prep.blob`）。製作相容 UPX 的靜態單檔時，須**先**用 UPX 壓縮基礎靜態 `node` 執行檔，**再**以 `postject` 注入 `build/sea-prep.blob`。

### `scripts/test.sh`
使用 Node.js 內建測試執行器（`node --test`）：
- **白盒測試**（與內部套件同目錄）：
  - `internal/audio/audio.test.js`
  - `internal/config/config.test.js`
  - `internal/hardware/hardware.test.js`
  - `internal/llm/llm.test.js`
  - `internal/protocol/mcp.test.js`
  - `internal/protocol/packet.test.js`
- **黑盒測試**（位於 `tests/`）：
  - `tests/config/config.test.js`
  - `tests/server/server.test.js`
- 自動建立 `build_test/`；設定 `COVERAGE=1` 時將 LCOV 報告寫入 `build_test/coverage/lcov.info`。

## 5. CI/CD 工作流程（`.github/workflows/`）

- **`ci.yml`**（推送 `main`、`master`、`feature/**`、`fix/**` 及面向 `main`/`master` 的 PR）：
  - `test-and-coverage`（`ubuntu-latest`、Node `26`、Python `3.12`）：`npm ci` → `sh scripts/build.sh` → `COVERAGE=1 sh scripts/test.sh` → 將 `build_test/coverage/` 封存上傳為 `lzvoxd-coverage-report`（保留 30 天）。
  - `alpine-musl-compat`（`node:26-alpine` 容器）：`npm ci` → `sh scripts/build.sh` → `sh scripts/test.sh`。
- **`release.yml`**（推送 `v*` 標籤）：
  - 於 `ubuntu-latest` 執行建置檢查與 `COVERAGE=1` 測試。
  - 打包 `lzvoxd-<tag>.tar.gz` 與 `lzvoxd-coverage-<tag>.tar.gz`，上傳產物並發布 GitHub Release。
