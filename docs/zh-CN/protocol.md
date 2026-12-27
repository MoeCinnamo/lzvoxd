# 协议与会话模块

涵盖 `internal/protocol/ota.js`、`internal/protocol/packet.js`、`internal/protocol/mcp.js` 与 `internal/session/session.js`。

## 1. HTTP OTA（`internal/protocol/ota.js`）

导出：`ota_HandleRequest`、`ota_HandleActivate`。

- **`GET /xiaozhi/ota` 或 `/xiaozhi/ota/`**：返回 `200` 与 `{ "status": "ok", "service": "lzvoxd" }`。
- **`POST /xiaozhi/ota` 或 `/xiaozhi/ota/`**：
  - 读取请求体上限 **1 MiB**（`ota_readBody`）；非法 JSON 或超限返回 `400`。
  - 读取可选 `application.version`（默认 `"1.0.0"`）。
  - `websocket.url` 优先使用 `config.wsPublicUrl`，否则按 `ws://<Host 或 127.0.0.1:port><wsPath>` 拼接。
  - 有意省略 `mqtt` 字段，使 `xiaozhi-esp32` 客户端走 WebSocket 通道。
  - 响应示例：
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
- **`POST /xiaozhi/ota/activate`**：单设备本机模式立即自动激活，返回 `200`：
  ```json
  { "message": "Device activated", "device_id": 1 }
  ```

## 2. 二进制帧格式（`internal/protocol/packet.js`）

导出：`PACKET_TYPE_OPUS`（`0`）、`PACKET_TYPE_JSON`（`1`）、`packet_DecodeBinary`、`packet_EncodeBinary`。

| 版本 | 帧头长度 | 布局（大端序） | 说明 |
| --- | --- | --- | --- |
| `v1` | 0 字节 | `<raw payload>` | 解码为 `type = PACKET_TYPE_OPUS`，`timestamp = 0`。 |
| `v2` | 16 字节 | `uint16 version (2)`、`uint16 type`、`uint32 reserved (0)`、`uint32 timestamp`、`uint32 payloadSize`、`<payload>` | 校验最小长度与载荷边界。 |
| `v3` | 4 字节 | `uint8 type`、`uint8 reserved (0)`、`uint16 payloadSize`、`<payload>` | 解码 `timestamp = 0`，校验长度与边界。 |

## 3. 双版本 MCP（`internal/protocol/mcp.js`）

导出：`MCP_VERSION_MODERN`（`"2026-07-28"`）、`MCP_VERSION_LEGACY`（`"2024-11-05"`）、`mcp_CreateClient`。

`mcp_CreateClient(sendJson, serverName = "lzvoxd", serverVersion = "0.1.0")` 通过 XiaoZhi `type: "mcp"` WebSocket 消息管理 JSON-RPC 2.0 请求：
- 请求 ID 从 `10000` 起递增。
- 单次请求超时时间 **5000 ms**。
- `mcp_Warmup(sessionId)`：
  1. 发送 `server/discover` 并附带新版 `_meta`（`io.modelcontextprotocol/protocolVersion`、`io.modelcontextprotocol/clientInfo`、`io.modelcontextprotocol/clientCapabilities`）。
  2. 若 `discover.supportedVersions` 包含 `2026-07-28` 则启用新版，否则使用 `2024-11-05`。
  3. 若返回 JSON-RPC 错误码 `-32601`，降级发送旧版 `initialize`（`protocolVersion: "2024-11-05"`）；其他错误返回 `{ ready: false, version: null, tools: [] }`。
  4. 分页调用 `tools/list`（最多 **10 页**，跟随 `nextCursor`）并缓存工具列表（`getTools()`）。
- `mcp_HandleResponse(payload)`：按 `payload.id` 匹配挂起请求、清除定时器并 resolve/reject（保留错误 `.code` 与 `.data`）。
- `mcp_CallTool(name, args, sessionId)`：调用 `tools/call`（新版协议时附带 `_meta`）。
- `mcp_Close()`：清理所有定时器并 reject 在途请求。

## 4. 会话状态机（`internal/session/session.js`）

导出：`session_Create(ws, config, headers)`。

每次 WebSocket 连接创建一个会话，生成随机 UUID `sessionId`，从请求头读取 `device-id`（默认 `"unknown-device"`）与 `protocol-version`（回退至 `config.protocolVersion`，仅接受 `1 | 2 | 3`）。

说明：`internal/app/app.js` 保持单设备模式，新连接建立时会关闭并替换旧会话。

### 上行 JSON 消息（`type`）

| 类型 | 状态 / 字段 | 行为 |
| --- | --- | --- |
| `hello` | `version`、`features.mcp` | 协商 `protocolVersion`（`1\|2\|3`），回复 `hello`（含 `transport: "websocket"`、`session_id`、`audio_params`）；若 `features.mcp` 为真则异步执行 `mcp_Warmup`。 |
| `listen` | `state: "start"` | 取消当前轮次，置 `listening = true`，清空音频帧缓冲。 |
| `listen` | `state: "stop"` | 置 `listening = false`，触发 `session_processUtterance()`。 |
| `listen` | `state: "detect"` | 空文本不处理；配置的 `wakeWords` 或客户端 `"唤醒"` 控制标记只记录唤醒日志，其他非空 `msg.text` 作为文字输入进入 LLM/TTS。 |
| `abort` | `reason` | 清空监听状态与缓冲，立即取消 LLM/TTS。 |
| `mcp` | `payload` | 转发 JSON-RPC 响应给 `mcp_HandleResponse`。 |

### 上行二进制帧

经 `packet_DecodeBinary(rawData, protocolVersion)` 解码，仅在 `listening === true` 且 `decoded.type === PACKET_TYPE_OPUS`、载荷非空时缓存。

### 下行 JSON 消息（`type`）

- `hello`：握手响应，包含 `session_id` 与 `audio_params`（`format: "opus"`、`sample_rate: config.audioOutputSampleRate`、`channels: 1`、`frame_duration: config.audioFrameDurationMs`）。
- `stt`：识别文本（`{ session_id, type: "stt", text }`）。
- `llm`：表情状态（`{ session_id, type: "llm", emotion: "happy", text: "🙂" }`）。
- `tts`：状态 `start`、`sentence_start`（含 `text`）与 `stop`。
- `alert`：非主动中断的异常通知（`{ session_id, type: "alert", status: "Error", message, emotion: "sad" }`）。

### 单轮处理与中断

1. `session_processUtterance` 先取消上一轮并创建新的 `AbortController`。
2. 调用 `audio_DecodeOpusFramesToWav` 将缓存的 Opus 帧解码为 16 kHz 单声道 WAV。
3. 调用 `asr_Transcribe`；结果为空或已中断时直接返回，不调用 LLM。
4. 将 `{ role: "user", content: text }` 追加至内存对话历史 `history`（初始包含 `config.llmSystemPrompt`）。
5. 流式调用 `llm_ChatStream`；每切分一句触发 `session_speakSentence`（`tts` `sentence_start` → `tts_Synthesize` → `audio_EncodeOpusFrames` → 逐帧发送，时间戳按 `audioFrameDurationMs` 递增）。
6. 若回复非空则追加 `{ role: "assistant", content: reply }`，并发送 `tts`（`state: "stop"`）。
