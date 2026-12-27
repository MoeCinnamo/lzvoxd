# lzvoxd（智声）架构与目录结构

## 1. 目录结构（保留 Go 风格）

```text
xiaozhi-server-node/
├── AGENTS.md                 # 固化工程规范（英文，禁止修改）
├── DECISIONS.md              # 架构决策记录
├── README.md                 # 英文 README
├── README_zh-CN.md           # 简体中文 README
├── README_zh-TW.md           # 繁体中文 README
├── README_ja-JP.md           # 日文 README
├── package.json              # Node.js ESM 清单（最小依赖）
├── config.example.json       # 统一配置模板（复制为 config.json）
├── cmd/
│   └── server/
│       └── main.js           # 命令行入口，调用 app_Run
├── internal/
│   ├── app/
│   │   └── app.js            # HTTP OTA + WebSocket 服务生命周期
│   ├── asr/
│   │   └── asr.js            # 本机 FunASR Worker 客户端（中/英/日）
│   ├── audio/
│   │   └── audio.js          # 基于 ffmpeg 的 Opus <-> PCM 转换
│   ├── config/
│   │   └── config.js         # Env / JSON / CLI 配置加载与校验
│   ├── hardware/
│   │   └── hardware.js       # NPU (OpenVINO) -> GPU -> CPU 选择与降级
│   ├── llm/
│   │   └── llm.js            # OpenAI 兼容流式对话客户端
│   ├── logger/
│   │   └── logger.js         # 标准 [INFO] / [WARN] / [ERROR] 日志
│   ├── protocol/
│   │   ├── mcp.js            # 双版本 MCP（2026-07-28 / 2024-11-05）
│   │   ├── ota.js            # HTTP OTA 查询与激活处理
│   │   └── packet.js         # 二进制协议 v1 / v2 / v3 封包与解包
│   ├── session/
│   │   └── session.js        # 单设备会话状态机
│   └── tts/
│       └── tts.js            # 本机 Piper TTS 客户端（默认 Xiao Ya）
├── docs/
│   ├── en/architecture.md
│   ├── zh-CN/architecture.md
│   ├── zh-TW/architecture.md
│   └── ja-JP/architecture.md
├── pkg/
│   └── ai_worker/
│       ├── hardware.py       # OpenVINO NPU -> GPU -> CPU 探测与降级
│       ├── requirements.txt  # Python Worker 依赖清单
│       └── worker.py         # 主程序托管的本机 HTTP Worker（/health、/asr、/tts）
├── scripts/
│   ├── build.sh              # 统一编译检查脚本（Windows 使用 MSYS2）
│   └── test.sh               # 统一测试脚本（Windows 使用 MSYS2）
└── tests/                    # Node.js 内置测试套件
```

## 2. 数据流

1. **OTA 发现**：设备请求 `POST /xiaozhi/ota/` → `ota_HandleRequest` 返回 WebSocket 地址、可选 Token、协议版本与 `server_time`。
2. **WebSocket 握手**：设备连接 `/xiaozhi/v1/` 并发送 `hello` → 服务端返回 `hello`（含 `session_id` 与 `audio_params`）。
3. **可选 MCP 预热**：服务端发起 `server/discover`（`2026-07-28`），若返回 `-32601` 则降级到旧版 `initialize`（`2024-11-05`），随后拉取 `tools/list`。
4. **单轮语音对话**：
   - 设备发送 `listen`（`start`）与二进制 Opus 帧（`v1` / `v2` / `v3`）。
   - 收到 `listen`（`stop`）后，服务端将 Opus 解码为 PCM 并调用本机 FunASR（`/asr`）。
   - 服务端下发 `stt` 文本，流式调用 OpenAI 兼容大模型（`/v1/chat/completions`），按句切分并调用本机 Piper TTS（`/tts`，默认语音 `xiao_ya`），编码为 Opus 帧后依次发送 `tts`（`start` → `sentence_start` → 二进制音频帧 → `stop`）。
5. **中断处理**：收到 `abort` 后立即取消当前 LLM / TTS 输出。

## 3. 硬件降级链

当 `HARDWARE_MODE=auto` 时，优先级为：
`NPU (OpenVINO)` → `GPU` → `CPU`

若用户显式指定 `npu` 或 `gpu` 但不可用，Worker 会输出 `[WARN] ` 日志并自动降级到下一可用设备。

## 4. Alpine Linux / musl libc 兼容性

- 使用纯 JavaScript ESM（运行时仅依赖 `ws`，其余使用 Node.js 内置模块）。
- 避免仅支持 glibc 的原生 C/C++ 插件；音频编解码通过 `ffmpeg` 完成。
- 编译与测试脚本均使用 POSIX `#!/bin/sh`（Windows 下通过 MSYS2 执行）。
