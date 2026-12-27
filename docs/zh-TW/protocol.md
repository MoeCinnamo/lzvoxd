# 協定與會話模組

涵蓋 `internal/protocol/ota.js`、`internal/protocol/packet.js`、`internal/protocol/mcp.js` 與 `internal/session/session.js`。

## 1. HTTP OTA（`internal/protocol/ota.js`）

匯出：`ota_HandleRequest`、`ota_HandleActivate`。

- **`GET /xiaozhi/ota` 或 `/xiaozhi/ota/`**：回傳 `200` 與 `{ "status": "ok", "service": "lzvoxd" }`。
- **`POST /xiaozhi/ota` 或 `/xiaozhi/ota/`**：
  - 請求內容上限 **1 MiB**（`ota_readBody`）；無效 JSON 或超過上限時回傳 `400`。
  - 讀取選用 `application.version`（預設 `"1.0.0"`）。
  - `websocket.url` 優先使用 `config.wsPublicUrl`，否則由 `ws://<Host 或 127.0.0.1:port><wsPath>` 組合。
  - 特意省略 `mqtt` 欄位，讓 `xiaozhi-esp32` 用戶端選用 WebSocket 通道。
  - 回應範例：
    ```json
    {
      "websocket": {
        "url": "ws://127.0.0.1:27321/xiaozhi/v1/",
        "token": "",
        "version": 1
      },
      "server_time": {
        "timestamp": 1700000000000,
        "timezone_offset": 480
      },
      "firmware": {
        "version": "1.0.0",
        "url": ""
      }
    }
    ```
- **`POST /xiaozhi/ota/activate`**：單裝置本機模式立即自動啟用，回傳 `200`：
  ```json
  { "message": "Device activated", "device_id": 1 }
  ```

## 2. 二進位封包格式（`internal/protocol/packet.js`）

匯出：`PACKET_TYPE_OPUS`（`0`）、`PACKET_TYPE_JSON`（`1`）、`packet_DecodeBinary`、`packet_EncodeBinary`。

| 版本 | 標頭長度 | 版面配置（大端序） | 說明 |
| --- | --- | --- | --- |
| `v1` | 0 位元組 | `<raw payload>` | 解碼為 `type = PACKET_TYPE_OPUS`，`timestamp = 0`。 |
| `v2` | 16 位元組 | `uint16 version (2)`、`uint16 type`、`uint32 reserved (0)`、`uint32 timestamp`、`uint32 payloadSize`、`<payload>` | 驗證最小長度與負載邊界。 |
| `v3` | 4 位元組 | `uint8 type`、`uint8 reserved (0)`、`uint16 payloadSize`、`<payload>` | 解碼 `timestamp = 0`，驗證長度與邊界。 |

## 3. 雙版本 MCP（`internal/protocol/mcp.js`）

匯出：`MCP_VERSION_MODERN`（`"2026-07-28"`）、`MCP_VERSION_LEGACY`（`"2024-11-05"`）、`mcp_CreateClient`。

`mcp_CreateClient(sendJson, serverName = "lzvoxd", serverVersion = "0.1.0")` 透過 XiaoZhi `type: "mcp"` WebSocket 訊息管理 JSON-RPC 2.0 請求：
- 請求 ID 由 `10000` 起遞增。
- 單次請求逾時 **5000 ms**。
- `mcp_Warmup(sessionId)`：
  1. 送出 `server/discover` 並附帶新版 `_meta`（`io.modelcontextprotocol/protocolVersion`、`io.modelcontextprotocol/clientInfo`、`io.modelcontextprotocol/clientCapabilities`）。
  2. 若 `discover.supportedVersions` 包含 `2026-07-28` 則啟用新版，否則使用 `2024-11-05`。
  3. 若回傳 JSON-RPC 錯誤碼 `-32601`，降級送出舊版 `initialize`（`protocolVersion: "2024-11-05"`）；其他錯誤回傳 `{ ready: false, version: null, tools: [] }`。
  4. 分頁呼叫 `tools/list`（最多 **10 頁**，追蹤 `nextCursor`）並快取工具清單（`getTools()`）。
- `mcp_HandleResponse(payload)`：依 `payload.id` 比對等待中請求、清除計時器並 resolve/reject（保留錯誤 `.code` 與 `.data`）。
- `mcp_CallTool(name, args, sessionId)`：呼叫 `tools/call`（新版協定時附帶 `_meta`）。
- `mcp_Close()`：清除所有計時器並 reject 在途請求。

## 4. 會話狀態機（`internal/session/session.js`）

匯出：`session_Create(ws, config, headers)`。

每次 WebSocket 連線建立一個會話，產生隨機 UUID `sessionId`，從標頭讀取 `device-id`（預設 `"unknown-device"`）與 `protocol-version`（回退至 `config.protocolVersion`，僅接受 `1 | 2 | 3`）。

說明：`internal/app/app.js` 維持單裝置模式，新連線建立時會關閉並取代舊會話。

### 上行 JSON 訊息（`type`）

| 類型 | 狀態 / 欄位 | 行為 |
| --- | --- | --- |
| `hello` | `version`、`features.mcp` | 協商 `protocolVersion`（`1\|2\|3`），回覆 `hello`（含 `transport: "websocket"`、`session_id`、`audio_params`）；若 `features.mcp` 為真則非同步執行 `mcp_Warmup`。 |
| `listen` | `state: "start"` | 取消目前輪次，設 `listening = true`，清空音訊幀緩衝。 |
| `listen` | `state: "stop"` | 設 `listening = false`，觸發 `session_processUtterance()`。 |
| `listen` | `state: "detect"` | 記錄喚醒詞日誌（`msg.text`）。 |
| `abort` | `reason` | 清空監聽狀態與緩衝，立即取消 LLM/TTS。 |
| `mcp` | `payload` | 轉發 JSON-RPC 回應至 `mcp_HandleResponse`。 |

### 上行二進位幀

經 `packet_DecodeBinary(rawData, protocolVersion)` 解碼，僅在 `listening === true` 且 `decoded.type === PACKET_TYPE_OPUS`、負載非空時緩衝。

### 下行 JSON 訊息（`type`）

- `hello`：握手回應，包含 `session_id` 與 `audio_params`（`format: "opus"`、`sample_rate: config.audioOutputSampleRate`、`channels: 1`、`frame_duration: config.audioFrameDurationMs`）。
- `stt`：辨識文字（`{ session_id, type: "stt", text }`）。
- `llm`：表情狀態（`{ session_id, type: "llm", emotion: "happy", text: "🙂" }`）。
- `tts`：狀態 `start`、`sentence_start`（含 `text`）與 `stop`。
- `alert`：非主動中斷的錯誤通知（`{ session_id, type: "alert", status: "Error", message, emotion: "sad" }`）。

### 單輪處理與中斷

1. `session_processUtterance` 先取消上一輪並建立新的 `AbortController`。
2. 呼叫 `audio_DecodeOpusFramesToWav` 將緩衝的 Opus 幀解碼為 16 kHz 單聲道 WAV。
3. 呼叫 `asr_Transcribe`；結果為空或已中斷時直接返回，不呼叫 LLM。
4. 將 `{ role: "user", content: text }` 加入記憶體對話歷史 `history`（初始包含 `config.llmSystemPrompt`）。
5. 串流呼叫 `llm_ChatStream`；每切出一句即觸發 `session_speakSentence`（`tts` `sentence_start` → `tts_Synthesize` → `audio_EncodeOpusFrames` → 逐幀送出，時間戳依 `audioFrameDurationMs` 遞增）。
6. 若回覆非空則加入 `{ role: "assistant", content: reply }`，並送出 `tts`（`state: "stop"`）。
