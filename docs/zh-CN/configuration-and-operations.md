# 配置、日志、测试与运维

涵盖 `cmd/server/main.js`、`internal/config/config.js`、`internal/logger/logger.js`、`scripts/build.sh`、`scripts/test.sh`、`tests/` 与 `.github/workflows/`。

## 1. CLI 入口（`cmd/server/main.js`）

- 调用 `config_Load(process.argv.slice(2))`。
- 若传入 `--help` 或 `-h`，打印使用说明并退出。
- 启动 `app_Run(config)`，并注册 `SIGINT` / `SIGTERM` 处理函数调用 `app.close()`（关闭活跃会话、WebSocket 服务、HTTP 服务，并向托管 AI Worker 发送 `SIGTERM`）。
- 启动致命错误通过 `[ERROR] ` 记录并以退出码 `1` 结束。

## 2. 配置管理（`internal/config/config.js`）

仅从 `config.json` 读取并叠加 CLI 参数覆盖，**不读取环境变量**。

### 基准目录解析（`config_ResolveExecDir`）
- 独立打包可执行文件（`path.basename(process.execPath)` 非 `node`/`node.exe`）：返回 `path.dirname(process.execPath)`。
- 通过 `node`/`node.exe` 运行脚本：返回 `process.cwd()`。

默认 `config.json` 不存在时静默使用默认值；若显式传入 `--config <path>` 且文件不存在则抛错。

### `config.json` 配置项与 CLI 参数

| JSON 键 | 默认值 | CLI 参数 | 校验 / 说明 |
| --- | --- | --- | --- |
| `device.host` | `"0.0.0.0"` | `--host` | 监听地址（启动时自动迁移旧版顶层 `host`） |
| `device.port` | `27321` | `--port` | 整数 `1..65535`（启动时自动迁移旧版顶层 `port`） |
| `user.host` | `"0.0.0.0"` | — | 用户后台接口监听地址 |
| `user.port` | `27320` | — | 整数 `1..65535`，不能与 `device.port` 相同 |
| `wsPath` | `"/xiaozhi/v1/"` | `--ws-path` | 自动去除末尾多余 `/` |
| `wsPublicUrl` | `""` | `--ws-url` | 覆盖 OTA 返回的 WebSocket URL |
| `authToken` | `""` | `--token` | 可选 WS Bearer 鉴权 Token |
| `protocolVersion` | `1` | — | `1`、`2` 或 `3` |
| `wakeWords` | `["你好，小智"]` | — | 单个唤醒词字符串或唤醒词数组，如 `["你好，小智", "你好，小美"]`；匹配项作为唤醒事件，其他非空文字进入对话 |
| `timezoneOffset` | `480` | — | OTA `server_time` 时区偏移（分钟） |
| `hardwareMode` | `"auto"` | `--hardware` | `auto`、`npu`、`gpu`、`cpu` |
| `aiWorkerAutoStart` | `true` | — | 仅在显式设为 `false` 时关闭 |
| `pythonBin` | `""` | — | 指定 Python 可执行文件；为空时依次尝试 `python3`、`python` |
| `aiWorkerHost` | `"127.0.0.1"` | — | `aiWorkerUrl` 为空时使用 |
| `aiWorkerPort` | `27322` | — | `aiWorkerUrl` 为空时使用 |
| `aiWorkerUrl` | `""` | `--worker-url` | 默认 `http://<aiWorkerHost>:<aiWorkerPort>` |
| `asr.language` | `"auto"` | `--lang` | `auto`、`zh`、`en`、`ja` |
| `asr.model` | `"iic/SenseVoiceSmall"` | — | FunASR 模型标识 |
| `tts.voice` | `"xiao_ya"` | `--voice` | 默认 Piper 音色 |
| `tts.language` | `"zh"` | `--tts-lang` | `zh`、`en`、`ja` |
| `tts.sampleRate` | `24000` | — | 目标 TTS 采样率（Hz） |
| `tts.modelPath` | `""` | — | 显式 `.onnx` 模型路径 |
| `tts.piperBin` | `"piper"` | — | Piper CLI 可执行文件 |
| `llm.baseUrl` | `"https://api.openai.com/v1"` | `--llm-base-url` | 自动去除末尾 `/` |
| `llm.apiKey` | `""` | `--llm-api-key` | 可选 Bearer API Key |
| `llm.model` | `"gpt-4o-mini"` | `--llm-model` | 模型名称 |
| `llm.systemPrompt` | XiaoZhi 默认提示词 | — | 初始 `system` 消息 |
| `llm.timeoutMs` | `60000` | — | 默认请求超时（ms） |
| `llm.temperature` | `0.7` | — | 采样温度 |
| `audio.ffmpegPath` | `"ffmpeg"` | — | `ffmpeg` 可执行文件 |
| `audio.frameDurationMs` | `60` | — | Opus 帧时长（ms） |
| `audio.inputSampleRate` | `16000` | — | 输入采样率（Hz） |
| `audio.outputSampleRate` | `24000` | — | 输出采样率（Hz） |

## 3. 日志（`internal/logger/logger.js`）

导出：`logger_Debug`、`logger_Info`、`logger_Warn`、`logger_Error`。

格式：`<yyyy-MM-dd HH:mm:ss> <前缀><消息>[ | <详情>]`
- `[DEBUG] `、`[INFO] ` 与 `[WARN] ` 输出到 `stdout`。
- `[ERROR] ` 输出到 `stderr`。
- 运维日志统一使用英文；`Error` 对象输出 `detail.message`。

## 4. 构建、测试与 SEA 打包

Windows 下需通过 **MSYS2** 执行 shell 脚本。

### `scripts/build.sh`
1. 要求 Node.js **> 22**（推荐 **26**）。
2. 对 `cmd/server/*.js`、`internal/*/*.js`、`tests/*/*.js` 执行 `node --check`。
3. 若存在 `python3`/`python`，对 `pkg/ai_worker/hardware.py` 与 `pkg/ai_worker/worker.py` 执行 `py_compile`（否则输出 `[WARN] `）。
4. 设置 `BUILD_SEA=1` 时生成 `build/sea-config.json`（`build/lzvoxd.cjs` → `build/sea-prep.blob`）。制作兼容 UPX 的静态单文件时，需**先**用 UPX 压缩基础静态 `node` 二进制，**再**用 `postject` 注入 `build/sea-prep.blob`。

### `scripts/test.sh`
使用 Node.js 内置测试运行器（`node --test`）：
- **白盒测试**（与内部包同目录）：
  - `internal/audio/audio.test.js`
  - `internal/config/config.test.js`
  - `internal/hardware/hardware.test.js`
  - `internal/llm/llm.test.js`
  - `internal/protocol/mcp.test.js`
  - `internal/protocol/packet.test.js`
- **黑盒测试**（位于 `tests/`）：
  - `tests/config/config.test.js`
  - `tests/server/server.test.js`
- 自动创建 `build_test/`；设置 `COVERAGE=1` 时将 LCOV 报告输出至 `build_test/coverage/lcov.info`。

## 5. CI/CD 工作流（`.github/workflows/`）

- **`ci.yml`**（推送 `main`、`master`、`feature/**`、`fix/**` 及面向 `main`/`master` 的 PR）：
  - `test-and-coverage`（`ubuntu-latest`、Node `26`、Python `3.12`）：`npm ci` → `sh scripts/build.sh` → `COVERAGE=1 sh scripts/test.sh` → 将 `build_test/coverage/` 打包上传为 `lzvoxd-coverage-report`（保留 30 天）。
  - `alpine-musl-compat`（`node:26-alpine` 容器）：`npm ci` → `sh scripts/build.sh` → `sh scripts/test.sh`。
- **`release.yml`**（推送 `v*` 标签）：
  - 在 `ubuntu-latest` 运行构建检查与 `COVERAGE=1` 测试。
  - 打包 `lzvoxd-<tag>.tar.gz` 与 `lzvoxd-coverage-<tag>.tar.gz`，上传制品并发布 GitHub Release。
