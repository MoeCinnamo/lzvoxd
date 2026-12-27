# Protocol & Session Modules

Covers `internal/protocol/ota.js`, `internal/protocol/packet.js`, `internal/protocol/mcp.js`, and `internal/session/session.js`.

## 1. HTTP OTA (`internal/protocol/ota.js`)

Exports: `ota_HandleRequest`, `ota_HandleActivate`.

- **`GET /xiaozhi/ota` or `/xiaozhi/ota/`**: returns `200` with `{ "status": "ok", "service": "lzvoxd" }`.
- **`POST /xiaozhi/ota` or `/xiaozhi/ota/`**:
  - Reads up to **1 MiB** of JSON body (`ota_readBody`); returns `400` on invalid JSON or oversized body.
  - Reads optional `application.version` (defaults to `"1.0.0"`).
  - Resolves `websocket.url` from `config.wsPublicUrl` if set, otherwise `ws://<Host header or 127.0.0.1:port><wsPath>`.
  - Deliberately omits the `mqtt` object so `xiaozhi-esp32` clients select WebSocket.
  - Response shape:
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
- **`POST /xiaozhi/ota/activate`**: single-device local mode auto-activates immediately with `200`:
  ```json
  { "message": "Device activated", "device_id": 1 }
  ```

## 2. Binary Framing (`internal/protocol/packet.js`)

Exports: `PACKET_TYPE_OPUS` (`0`), `PACKET_TYPE_JSON` (`1`), `packet_DecodeBinary`, `packet_EncodeBinary`.

| Version | Header Size | Layout (big-endian) | Notes |
| --- | --- | --- | --- |
| `v1` | 0 bytes | `<raw payload>` | Decodes as `type = PACKET_TYPE_OPUS`, `timestamp = 0`. |
| `v2` | 16 bytes | `uint16 version (2)`, `uint16 type`, `uint32 reserved (0)`, `uint32 timestamp`, `uint32 payloadSize`, `<payload>` | Validates minimum length and payload bounds. |
| `v3` | 4 bytes | `uint8 type`, `uint8 reserved (0)`, `uint16 payloadSize`, `<payload>` | Decodes with `timestamp = 0`; validates length and bounds. |

## 3. Dual-Version MCP (`internal/protocol/mcp.js`)

Exports: `MCP_VERSION_MODERN` (`"2026-07-28"`), `MCP_VERSION_LEGACY` (`"2024-11-05"`), `mcp_CreateClient`.

`mcp_CreateClient(sendJson, serverName = "lzvoxd", serverVersion = "0.1.0")` manages JSON-RPC 2.0 requests over XiaoZhi `type: "mcp"` WebSocket messages:
- Request IDs start at `10000` and increment per call.
- Each request times out after **5000 ms**.
- `mcp_Warmup(sessionId)`:
  1. Sends `server/discover` with modern `_meta` (`io.modelcontextprotocol/protocolVersion`, `io.modelcontextprotocol/clientInfo`, `io.modelcontextprotocol/clientCapabilities`).
  2. If `discover.supportedVersions` includes `2026-07-28`, uses modern mode; otherwise uses `2024-11-05`.
  3. If `server/discover` fails with JSON-RPC code `-32601`, falls back to legacy `initialize` (`protocolVersion: "2024-11-05"`). Other errors return `{ ready: false, version: null, tools: [] }`.
  4. Paginates `tools/list` up to **10 pages** (following `nextCursor`) and caches the tool list (`getTools()`).
- `mcp_HandleResponse(payload)`: matches pending call by `payload.id`, clears timeout, and resolves `payload.result` or rejects with `payload.error` (preserving `.code` and `.data`).
- `mcp_CallTool(name, args, sessionId)`: calls `tools/call` (attaching modern `_meta` when negotiated version is `2026-07-28`).
- `mcp_Close()`: clears all pending timers and rejects in-flight requests.

## 4. Session State Machine (`internal/session/session.js`)

Exports: `session_Create(ws, config, headers)`.

Each WebSocket connection creates a single session with a random UUID (`sessionId`), `deviceId` from the `device-id` header (default `"unknown-device"`), and `protocolVersion` from the `protocol-version` header or `config.protocolVersion` (validated to `1 | 2 | 3`).

Note: `internal/app/app.js` enforces single-device mode — when a new WebSocket connects, any existing session is closed and replaced.

### Inbound JSON Messages (`type`)

| Type | State / Fields | Behavior |
| --- | --- | --- |
| `hello` | `version`, `features.mcp` | Negotiates `protocolVersion` (`1\|2\|3`), replies `hello` with `transport: "websocket"`, `session_id`, and `audio_params`. Starts `mcp_Warmup` asynchronously if `features.mcp` is truthy. |
| `listen` | `state: "start"` | Cancels any active turn, sets `listening = true`, resets frame buffer. |
| `listen` | `state: "stop"` | Sets `listening = false` and runs `session_processUtterance()`. |
| `listen` | `state: "detect"` | Logs wake word event (`msg.text`). |
| `abort` | `reason` | Clears listening/buffer and cancels active LLM/TTS turn immediately. |
| `mcp` | `payload` | Forwards JSON-RPC response to `mcp_HandleResponse`. |

### Inbound Binary Frames

Decoded with `packet_DecodeBinary(rawData, protocolVersion)`. Frames are only buffered while `listening === true` and `decoded.type === PACKET_TYPE_OPUS` with non-empty payload.

### Outbound JSON Messages (`type`)

- `hello`: handshake acknowledgement with `session_id` and `audio_params` (`format: "opus"`, `sample_rate: config.audioOutputSampleRate`, `channels: 1`, `frame_duration: config.audioFrameDurationMs`).
- `stt`: recognized user text (`{ session_id, type: "stt", text }`).
- `llm`: emotion indicator (`{ session_id, type: "llm", emotion: "happy", text: "🙂" }`).
- `tts`: state transitions `start`, `sentence_start` (with `text`), and `stop`.
- `alert`: sent on non-abort turn errors (`{ session_id, type: "alert", status: "Error", message, emotion: "sad" }`).

### Turn Processing & Cancellation

1. `session_processUtterance` cancels any prior active turn and creates a new `AbortController`.
2. Decodes buffered Opus frames → 16 kHz mono WAV via `audio_DecodeOpusFramesToWav`.
3. Transcribes WAV via `asr_Transcribe`. Empty or aborted results stop early without calling the LLM.
4. Appends `{ role: "user", content: text }` to in-memory conversation `history` (initialized with `config.llmSystemPrompt`).
5. Streams `llm_ChatStream`; each completed sentence triggers `session_speakSentence` (`tts` `sentence_start` → `tts_Synthesize` → `audio_EncodeOpusFrames` → binary frames with timestamp incremented by `audioFrameDurationMs`).
6. Appends `{ role: "assistant", content: reply }` to `history` if non-empty, and sends `tts` (`state: "stop"`).
