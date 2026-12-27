# lzvoxd（智声）架构与目录结构

相关文档：
- 协议与会话：[protocol.md](protocol.md)
- 音频、AI 客户端与 Python Worker：[audio-and-ai.md](audio-and-ai.md)
- 配置、日志、测试与运维：[configuration-and-operations.md](configuration-and-operations.md)

## 1. 目录结构

```text
xiaozhi-server-node/
├── .github/
│   └── workflows/
│       ├── ci.yml                # Ubuntu 构建/测试/覆盖率 + node:26-alpine musl 检查
│       └── release.yml           # Tag (v*) 验证与 GitHub Release 打包
├── AGENTS.md                     # 固化工程规范（英文，禁止修改）
├── DECISIONS.md                  # 架构决策记录
├── SECURITY.md                   # 安全策略
├── README.md                     # 英文 README
├── README_zh-CN.md               # 简体中文 README
├── README_zh-TW.md               # 繁体中文 README
├── README_ja-JP.md               # 日文 README
├── package.json                  # Node.js ESM 清单（Node > 22，仅依赖 ws）
├── config.example.json           # 统一配置模板（复制为 config.json）
├── cmd/
│   └── server/
│       └── main.js               # 命令行入口，加载配置并调用 app_Run
├── internal/
│   ├── app/
│   │   └── app.js                # HTTP 服务、WS 升级鉴权与 AI Worker 生命周期管理
│   ├── asr/
│   │   └── asr.js                # 本机 FunASR Worker 客户端（/asr，中/英/日）
│   ├── audio/
│   │   ├── audio.js              # ffmpeg Opus <-> PCM 桥接与纯 JS Ogg/Opus 封包/解包
│   │   └── audio.test.js         # 白盒单元测试
│   ├── config/
│   │   ├── config.js             # config.json（可执行文件目录）+ CLI 参数加载与校验
│   │   └── config.test.js        # 白盒单元测试
│   ├── hardware/
│   │   ├── hardware.js           # NPU (OpenVINO) -> GPU -> CPU 选择与降级
│   │   └── hardware.test.js      # 白盒单元测试
│   ├── llm/
│   │   ├── llm.js                # OpenAI 兼容 SSE 流式客户端与按句切分
│   │   └── llm.test.js           # 白盒单元测试
│   ├── logger/
│   │   └── logger.js             # 标准 [DEBUG] / [INFO] / [WARN] / [ERROR] 英文日志
│   ├── protocol/
│   │   ├── mcp.js                # 双版本 MCP 客户端（2026-07-28 / 2024-11-05）
│   │   ├── mcp.test.js           # 白盒单元测试
│   │   ├── ota.js                # HTTP OTA 查询与自动激活处理
│   │   ├── packet.js             # 二进制协议 v1 / v2 / v3 封包与解包
│   │   └── packet.test.js        # 白盒单元测试
│   ├── session/
│   │   └── session.js            # 单设备会话状态机
│   └── tts/
│       └── tts.js                # 本机 Piper TTS 客户端（/tts，默认 xiao_ya）
├── docs/
│   ├── en/                       # architecture.md、protocol.md、audio-and-ai.md、configuration-and-operations.md
│   ├── zh-CN/                    # architecture.md、protocol.md、audio-and-ai.md、configuration-and-operations.md
│   ├── zh-TW/                    # architecture.md、protocol.md、audio-and-ai.md、configuration-and-operations.md
│   └── ja-JP/                    # architecture.md、protocol.md、audio-and-ai.md、configuration-and-operations.md
├── pkg/
│   └── ai_worker/
│       ├── __init__.py           # 从 include/ 再导出公共接口
│       ├── include/
│       │   └── __init__.py       # 对主项目导出的公共接口
│       ├── internal/
│       │   ├── __init__.py
│       │   ├── hardware.py       # 多厂商 NPU/GPU/CPU 探测与索引选择
│       │   ├── hardware_test.py  # 白盒单元测试
│       │   └── worker.py         # 主程序托管的本机 HTTP Worker（/health、/asr、/tts）
│       ├── tests/
│       │   └── worker_test.py    # 通过 include/ 的黑盒测试
│       ├── scripts/
│       │   └── test.sh           # 独立测试与覆盖率脚本
│       └── requirements.txt      # Python Worker 依赖清单
├── scripts/
│   ├── build.sh                  # 统一编译检查与 SEA 配置脚本（Windows 使用 MSYS2）
│   └── test.sh                   # 统一白盒/黑盒测试脚本（Windows 使用 MSYS2）
└── tests/
    ├── config/
    │   └── config.test.js        # 黑盒配置测试
    └── server/
        └── server.test.js        # 黑盒 HTTP OTA 与 WebSocket 测试
```

生成目录（不提交到仓库）：
- `build/` — Node.js SEA 配置与打包产物（`BUILD_SEA=1`）。
- `build_test/` — 测试输出与覆盖率报告（`COVERAGE=1` 时生成 `build_test/coverage/lcov.info`）。

## 2. 接口清单

### 主服务端（`internal/app/app.js`，默认 `0.0.0.0:27321`）

| 路径 | 方法 / 协议 | 说明 |
| --- | --- | --- |
| `/health` | `GET` (HTTP) | 返回 `status`、`service`、当前 `hardware`、`workerOnline` 与 `voice`。 |
| `/xiaozhi/ota`、`/xiaozhi/ota/` | `GET` / `POST` (HTTP) | `GET` 返回存活状态；`POST` 返回 `websocket`（`url`、`token`、`version`）、`server_time` 与 `firmware`（省略 `mqtt` 字段以让设备走 WebSocket）。 |
| `/xiaozhi/ota/activate` | `POST` (HTTP) | 单设备本机模式立即自动激活（`device_id: 1`）。 |
| `/xiaozhi/v1/`（可通过 `wsPath` 配置） | WebSocket | 单设备语音与 MCP 通道；配置 `authToken` 时校验 `Authorization: Bearer <authToken>`，新连接会替换旧会话。 |

### 本机 AI Worker（`pkg/ai_worker/internal/worker.py`，默认 `127.0.0.1:27322`）

| 路径 | 方法 | 说明 |
| --- | --- | --- |
| `/health` | `GET` | 返回 `available_devices`、`selected_device`、`fallback`、`default_voice` 及支持语言（`zh`、`en`、`ja`）。 |
| `/asr` | `POST` | 接收 `{ audio_b64, language, model, hardware_mode }`，调用 FunASR 返回 `{ text, language, device }`。 |
| `/tts` | `POST` | 接收 `{ text, voice, language, sample_rate }`，调用 Piper TTS CLI 返回 `audio/wav` 及 `X-Sample-Rate`、`X-Voice` 响应头。 |

## 3. 托管 AI Worker 生命周期

当 `aiWorkerAutoStart` 不为 `false` 时（`internal/app/app.js`）：
1. 先探测 `${aiWorkerUrl}/health`（超时 800 ms），若已在线则直接复用。
2. 优先在 `config.baseDir` 下查找 `pkg/ai_worker/worker.py`，不存在时回退到仓库根目录。
3. 使用 `config.pythonBin`（若已配置），否则依次尝试 `python3`、`python`，启动 `worker.py --config <configPath> --host <workerHost> --port <workerPort>`。
4. 转发子进程 stdout/stderr，并轮询 `/health` 最多 5 秒。
5. 主服务收到 `SIGINT` / `SIGTERM` 优雅关闭时，向托管的 Worker 发送 `SIGTERM`。

Piper TTS 模型路径解析顺序：优先使用 `tts.modelPath`，否则查找 `pkg/ai_worker/models/<voice>.onnx`。

## 4. 数据流与二进制帧格式

1. **OTA 发现**：设备请求 `POST /xiaozhi/ota/` → `ota_HandleRequest` 返回 WebSocket 地址（优先 `wsPublicUrl`，否则由 `Host` + `wsPath` 拼接）、可选 Token、协议版本与 `server_time`。
2. **WebSocket 握手**：设备连接 `wsPath` 并发送 `hello`（可协商 `version` `1 | 2 | 3`）→ 服务端返回 `hello`（含 `session_id` 与 `audio_params`：`opus`、`audio.outputSampleRate`、单声道、`audio.frameDurationMs`）。
3. **可选 MCP 预热**：若 `hello.features.mcp` 为真，`mcp_Warmup` 发起 `server/discover`（`2026-07-28`）；收到 `-32601` 错误时降级到 `initialize`（`2024-11-05`），随后分页拉取 `tools/list`（最多 10 页）。
4. **单轮语音对话**：
   - 收到 `listen`（`state: "start"`）时取消当前输出并缓存二进制 Opus 帧；`state: "detect"` 中匹配 `wakeWords` 的内容仅记录唤醒事件，其他非空文字进入 LLM/TTS。
   - 二进制协议帧（`internal/protocol/packet.js`）：
     - `v1`：裸 Opus 载荷。
     - `v2`：16 字节头（`uint16` version、`uint16` type、`uint32` reserved、`uint32` timestamp、`uint32` payload size）+ 载荷。
     - `v3`：4 字节头（`uint8` type、`uint8` reserved、`uint16` payload size）+ 载荷。
   - 收到 `listen`（`state: "stop"`）后，`internal/audio` 将裸 Opus 帧封装为最小 Ogg/Opus 容器（含 CRC32），经 `ffmpeg` 解码为 16 kHz 单声道 WAV 并调用 `/asr`（FunASR）。
   - 服务端下发 `stt` 文本，发送 `llm` 表情（`happy`）和 `tts`（`start`），流式请求 `POST ${llm.baseUrl}/chat/completions`。
   - `llm_SplitSentences` 每切分出一句，即发送 `tts`（`sentence_start`），调用 `/tts`（Piper TTS），经 `ffmpeg` 编码为 Opus 并从 Ogg 提取裸帧逐帧下发。
   - 未中断结束时发送 `tts`（`state: "stop"`）。
5. **中断处理**：收到 `abort`（或新的 `listen` `start`）时立即触发 `AbortController.abort()` 并停止 TTS 输出。

## 5. 配置与命令行覆盖

`internal/config/config.js` 从 `config.json` 加载配置并应用 CLI 参数覆盖（不读取环境变量）：
- **基准目录解析（`config_ResolveExecDir`）**：
  - 独立打包可执行文件：`path.dirname(process.execPath)`。
  - 通过 `node` / `node.exe` 运行脚本：`process.cwd()`。
- **配置校验（`config_Validate`）**：
  - `port`：整数 `1..65535`
  - `hardwareMode`：`all`（默认）、`auto`，或逗号分隔的 `npu[:N]`、`gpu[:N]`、`cpu[:N]`
  - `asr.language`：`auto | zh | en | ja`
  - `tts.language`：`zh | en | ja`
  - `protocolVersion`：`1 | 2 | 3`
- **`config.json` 主要配置项**：
  - 服务端：`host`、`port`、`wsPath`、`wsPublicUrl`、`authToken`、`protocolVersion`、`timezoneOffset`
  - 硬件与 Worker：`hardwareMode`、`aiWorkerAutoStart`、`pythonBin`、`aiWorkerHost`、`aiWorkerPort`、`aiWorkerUrl`
  - `asr`：`language`（`auto`）、`model`（`iic/SenseVoiceSmall`）
  - `tts`：`voice`（`xiao_ya`）、`language`（`zh`）、`sampleRate`（`24000`）、`modelPath`、`piperBin`（`piper`）
  - `llm`：`baseUrl`（`https://api.openai.com/v1`）、`apiKey`、`model`（`gpt-4o-mini`）、`systemPrompt`、`timeoutMs`（`60000`）、`temperature`（`0.7`）
  - `audio`：`ffmpegPath`（`ffmpeg`）、`frameDurationMs`（`60`）、`inputSampleRate`（`16000`）、`outputSampleRate`（`24000`）
- **`config_Load` 支持的 CLI 参数**：
  - `--help` / `-h` 列出的参数：`--config`、`--host`、`--port`、`--hardware`、`--voice`、`--lang`、`--worker-url`
  - 额外支持的参数：`--ws-path`、`--ws-url`、`--token`、`--tts-lang`、`--llm-base-url`、`--llm-api-key`、`--llm-model`

## 6. 硬件选择模式

优先级：`NPU (OpenVINO)` → `GPU (NVIDIA CUDA / AMD ROCm / Intel XPU / OpenVINO / DirectML)` → `CPU`。

- **`all`（默认）**：同时启用本机**全部可用设备**（包含带索引设备如 `npu:0`、`gpu:0`、`gpu:1`）。
- **`auto`**：智能降级，选择优先级最高的单个可用设备。
- **显式 / 带索引指定**（如 `npu`、`gpu:1`、`npu:0,gpu:1`）：任意指定设备不可用时输出 `[ERROR] ` 并立即退出。

在 `pkg/ai_worker/internal/worker.py` 中，`worker_getAsrModel` 通过 `hardware_ResolveFunAsrDevice` 安全映射设备（CUDA/ROCm → `cuda:N`，Intel XPU → `xpu:N`，其余回退 `cpu`）。

## 7. 构建、测试、SEA 打包与 CI/CD

- **编译检查（`scripts/build.sh`）**：
  - 校验 Node.js **> 22**（推荐 **26**）。
  - 对 `cmd/server/*.js internal/*/*.js tests/*/*.js` 执行 `node --check`。
  - 若存在 Python，对 `pkg/ai_worker/hardware.py` 与 `pkg/ai_worker/worker.py` 执行 `py_compile`。
  - 设置 `BUILD_SEA=1` 时生成 `build/sea-config.json`，用于静态链接 Node.js SEA 单文件打包（使用 UPX 时需**先**压缩基础静态 `node` 二进制，**再**用 `postject` 注入 `build/sea-prep.blob`）。
- **测试（`scripts/test.sh`）**：
  - 使用 Node.js 内置测试运行器执行白盒测试（`internal/*/*.test.js`）与黑盒测试（`tests/*/*.test.js`）。
  - 自动创建 `build_test/`；设置 `COVERAGE=1` 时输出 `build_test/coverage/lcov.info`。
- **CI/CD**：
  - `.github/workflows/ci.yml`：在 `ubuntu-latest`（Node 26、Python 3.12）运行构建、测试与覆盖率归档，并在 `node:26-alpine` 容器内验证 musl libc 兼容性。
  - `.github/workflows/release.yml`：推送 `v*` 标签时运行验证并发布包含源码与覆盖率报告的 GitHub Release。

## 8. Alpine Linux / musl libc 兼容性

- 使用纯 JavaScript ESM（`"type": "module"`），运行时仅依赖 `ws`。
- 避免仅支持 glibc 的原生 C/C++ 插件；音频编解码通过 `ffmpeg` 子进程桥接（`[musl-compat]`）与纯 JS Ogg/Opus 封包实现。
- 编译与测试脚本均使用 POSIX `#!/bin/sh`（Windows 下通过 MSYS2 执行）。
