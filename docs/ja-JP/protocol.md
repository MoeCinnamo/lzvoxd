# プロトコル・セッションモジュール

対象：`internal/protocol/ota.js`、`internal/protocol/packet.js`、`internal/protocol/mcp.js`、`internal/session/session.js`。

## 1. HTTP OTA（`internal/protocol/ota.js`）

エクスポート：`ota_HandleRequest`、`ota_HandleActivate`。

- **`GET /xiaozhi/ota` / `/xiaozhi/ota/`**：`200` と `{ "status": "ok", "service": "lzvoxd" }` を返却。
- **`POST /xiaozhi/ota` / `/xiaozhi/ota/`**：
  - リクエストボディ上限は **1 MiB**（`ota_readBody`）。不正な JSON または上限超過は `400`。
  - 任意の `application.version` を参照（既定値 `"1.0.0"`）。
  - `websocket.url` は `config.wsPublicUrl` があれば優先、未指定時は `ws://<Host または 127.0.0.1:port><wsPath>` を組み立て。
  - `xiaozhi-esp32` が WebSocket を選択するよう、`mqtt` フィールドは意図的に省略。
  - レスポンス例：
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
- **`POST /xiaozhi/ota/activate`**：単一デバイスローカルモードで即時自動有効化し、`200` を返却：
  ```json
  { "message": "Device activated", "device_id": 1 }
  ```

## 2. バイナリフレーム（`internal/protocol/packet.js`）

エクスポート：`PACKET_TYPE_OPUS`（`0`）、`PACKET_TYPE_JSON`（`1`）、`packet_DecodeBinary`、`packet_EncodeBinary`。

| バージョン | ヘッダー長 | レイアウト（ビッグエンディアン） | 備考 |
| --- | --- | --- | --- |
| `v1` | 0 バイト | `<raw payload>` | `type = PACKET_TYPE_OPUS`、`timestamp = 0` としてデコード。 |
| `v2` | 16 バイト | `uint16 version (2)`, `uint16 type`, `uint32 reserved (0)`, `uint32 timestamp`, `uint32 payloadSize`, `<payload>` | 最小長およびペイロード境界を検証。 |
| `v3` | 4 バイト | `uint8 type`, `uint8 reserved (0)`, `uint16 payloadSize`, `<payload>` | `timestamp = 0` でデコードし、長さと境界を検証。 |

## 3. デュアルバージョン MCP（`internal/protocol/mcp.js`）

エクスポート：`MCP_VERSION_MODERN`（`"2026-07-28"`）、`MCP_VERSION_LEGACY`（`"2024-11-05"`）、`mcp_CreateClient`。

`mcp_CreateClient(sendJson, serverName = "lzvoxd", serverVersion = "0.1.0")` は XiaoZhi の `type: "mcp"` WebSocket メッセージ上で JSON-RPC 2.0 要求を管理します：
- リクエスト ID は `10000` からインクリメント。
- 各リクエストのタイムアウトは **5000 ms**。
- `mcp_Warmup(sessionId)`：
  1. 新版 `_meta`（`io.modelcontextprotocol/protocolVersion`, `io.modelcontextprotocol/clientInfo`, `io.modelcontextprotocol/clientCapabilities`）付きで `server/discover` を送信。
  2. `discover.supportedVersions` に `2026-07-28` が含まれる場合は新版、それ以外は `2024-11-05` を採用。
  3. JSON-RPC エラー `-32601` の場合は旧版 `initialize`（`protocolVersion: "2024-11-05"`）へフォールバック。その他エラーは `{ ready: false, version: null, tools: [] }` を返却。
  4. `nextCursor` を辿って `tools/list` を最大 **10 ページ** 取得し、`getTools()` 用にキャッシュ。
- `mcp_HandleResponse(payload)`：`payload.id` で保留中リクエストを照合し、タイマー解除の上 resolve/reject（`.code` / `.data` を保持）。
- `mcp_CallTool(name, args, sessionId)`：`tools/call` を実行（新版時は `_meta` を付与）。
- `mcp_Close()`：すべてのタイマーを解除し、保留中リクエストを reject。

## 4. セッションステートマシン（`internal/session/session.js`）

エクスポート：`session_Create(ws, config, headers)`。

各 WebSocket 接続ごとにランダム UUID の `sessionId` を発行し、`device-id` ヘッダー（既定 `"unknown-device"`）と `protocol-version` ヘッダー（`config.protocolVersion` にフォールバック、`1 | 2 | 3` を検証）を読み取ります。

注記：`internal/app/app.js` は単一デバイスモードであり、新規接続時は既存セッションを閉じて置換します。

### 受信 JSON メッセージ（`type`）

| 種別 | 状態 / フィールド | 動作 |
| --- | --- | --- |
| `hello` | `version`, `features.mcp` | `protocolVersion`（`1\|2\|3`）を交渉し、`transport: "websocket"`、`session_id`、`audio_params` 付きで `hello` を返信。`features.mcp` が真なら非同期で `mcp_Warmup` を開始。 |
| `listen` | `state: "start"` | 実行中ターンをキャンセルし、`listening = true` に設定してフレームバッファをリセット。 |
| `listen` | `state: "stop"` | `listening = false` にし、`session_processUtterance()` を実行。 |
| `listen` | `state: "detect"` | ウェイクワード（`msg.text`）をログ出力。 |
| `abort` | `reason` | バッファと聴取状態をクリアし、LLM/TTS を即時キャンセル。 |
| `mcp` | `payload` | JSON-RPC レスポンスを `mcp_HandleResponse` へ転送。 |

### 受信バイナリフレーム

`packet_DecodeBinary(rawData, protocolVersion)` でデコードし、`listening === true` かつ `decoded.type === PACKET_TYPE_OPUS`、ペイロード非空の場合のみバッファに蓄積します。

### 送信 JSON メッセージ（`type`）

- `hello`：ハンドシェイク応答（`session_id`, `audio_params`: `opus`, `sample_rate`, `channels: 1`, `frame_duration`）。
- `stt`：認識テキスト（`{ session_id, type: "stt", text }`）。
- `llm`：感情表現（`{ session_id, type: "llm", emotion: "happy", text: "🙂" }`）。
- `tts`：`start`、`sentence_start`（`text` 付き）、`stop`。
- `alert`：中断以外のターンエラー通知（`{ session_id, type: "alert", status: "Error", message, emotion: "sad" }`）。

### ターン処理と中断

1. `session_processUtterance` が前回ターンをキャンセルし、新しい `AbortController` を生成。
2. `audio_DecodeOpusFramesToWav` で Opus フレームを 16 kHz モノラル WAV にデコード。
3. `asr_Transcribe` を実行。空結果または中断時は LLM を呼ばずに終了。
4. メモリ上の会話履歴 `history`（初期値は `config.llmSystemPrompt`）に `{ role: "user", content: text }` を追加。
5. `llm_ChatStream` をストリーミング実行し、文が確定するたびに `session_speakSentence`（`tts` `sentence_start` → `tts_Synthesize` → `audio_EncodeOpusFrames` → `audioFrameDurationMs` 刻みのタイムスタンプでバイナリ送信）を呼び出し。
6. 応答が空でなければ `{ role: "assistant", content: reply }` を履歴に追加し、`tts`（`state: "stop"`）を送信。
