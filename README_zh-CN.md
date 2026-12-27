# 智声

轻量级、单设备 Node.js 后端，兼容 [xiaozhi-esp32](https://github.com/78/xiaozhi-esp32) 协议（`HTTP OTA`、`WebSocket v1/v2/v3` 及双版本 `MCP`）。

语言：[English](README.md) | [简体中文](README_zh-CN.md) | [繁體中文](README_zh-TW.md) | [日本語](README_ja-JP.md)

文档：
- 架构与目录结构：[docs/zh-CN/architecture.md](docs/zh-CN/architecture.md)
- 用户后台接口：[docs/zh-CN/user-api.md](docs/zh-CN/user-api.md)

## 核心特性

- **协议兼容**：`POST /xiaozhi/ota/`、`POST /xiaozhi/ota/activate`、WebSocket JSON 控制消息与二进制音频（`v1` 裸 Opus、`v2` 时间戳头、`v3` 轻量头）、双版本 MCP（`2026-07-28` / `2024-11-05`）。
- **本机语音（中文 / 英语 / 日语）**：
  - 语音识别（ASR）：**FunASR**（本机 Python Worker）
  - 语音合成（TTS）：**Piper TTS**（默认语音：**Xiao Ya**，支持用户自定义选择）
- **OpenAI 兼容大模型接口**：流式调用 `/v1/chat/completions`，统一通过 `config.json`（`llm.baseUrl`、`llm.apiKey`、`llm.model`）配置。
- **多厂商硬件选择（Intel NPU + NVIDIA / AMD / Intel GPU）**：
  - `all`（默认）：同时启用本机**全部可用设备**（`NPU -> GPU -> CPU`）。
  - `auto`：智能降级，自动选择优先级最高的单个可用设备。
  - 显式/带索引指定（如 `npu`、`gpu:1`、`npu:0,gpu:1`）：任意指定设备不可用时直接报错退出。
- **兼容 Alpine Linux 与 musl libc**：纯 Node.js ESM，保留 Go 风格目录结构与 `pkg_Func` 命名规范。

## 快速开始

### 环境要求
- Node.js **> 22**（推荐 **26**，已在 `v26.13.0` 验证）
- `ffmpeg`（用于 Opus 与 PCM 转换）
- Python 3.10+（用于本机 FunASR / Piper / OpenVINO Worker）
- Windows 下需使用 **MSYS2** 运行 `scripts/build.sh` 与 `scripts/test.sh`

### 1. 配置
复制 `config.example.json` 为 `config.json` 并填写 OpenAI 兼容接口信息：

```sh
cp config.example.json config.json
```

常用配置项（`config.json`）：
- `device.host` / `device.port`：HTTP OTA 与 WebSocket 监听地址（默认 `0.0.0.0:27321`；启动时自动迁移旧版顶层 `host`/`port`）
- `user.host` / `user.port`：用户后台接口监听地址（默认 `0.0.0.0:27320`）
- `authToken`：WebSocket 鉴权 Bearer Token（可选）
- `llm.baseUrl`：大模型接口地址（如 `https://api.openai.com/v1` 或本地 Ollama/vLLM）
- `llm.apiKey`：大模型 API Key
- `llm.model`：模型名称
- `hardwareMode`：`all`（默认）、`auto`，或显式/带索引多设备列表（如 `npu`、`gpu:1`、`npu:0,gpu:1`）
- `aiWorkerUrl`：可选覆盖；留空时自动由 `aiWorkerHost` + `aiWorkerPort` 生成（默认 `http://127.0.0.1:27322`）
- `asr.language`：`auto`、`zh`、`en`、`ja`
- `tts.voice`：默认 `xiao_ya`
- `tts.language`：`zh`、`en`、`ja`

### 2. 编译检查与测试

```sh
bash scripts/build.sh
bash scripts/test.sh
```

### 3. 启动服务端

```sh
node cmd/server/main.js
```

也支持命令行参数覆盖 `config.json`：

```sh
node cmd/server/main.js --host 127.0.0.1 --port 27321 --hardware auto --voice xiao_ya --lang zh
```

### 4. 启动本机 AI Worker（FunASR + Piper TTS + OpenVINO）

```sh
python -m pip install -r pkg/ai_worker/requirements.txt
sh pkg/ai_worker/scripts/test.sh
python pkg/ai_worker/internal/worker.py
```

## 使用 Xiaozhi-ai.exe 测试

将客户端的 OTA 地址指向 `http://127.0.0.1:27321/xiaozhi/ota/`（或直接将 WebSocket 地址指向 `ws://127.0.0.1:27321/xiaozhi/v1/`）。
