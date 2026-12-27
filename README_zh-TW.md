# 智聲

輕量級、單裝置 Node.js 後端，相容 [xiaozhi-esp32](https://github.com/78/xiaozhi-esp32) 協定（`HTTP OTA`、`WebSocket v1/v2/v3` 及雙版本 `MCP`）。

語言：[English](README.md) | [简体中文](README_zh-CN.md) | [繁體中文](README_zh-TW.md) | [日本語](README_ja-JP.md)

文件：
- 架構與目錄結構：[docs/zh-TW/architecture.md](docs/zh-TW/architecture.md)
- 使用者後台介面：[docs/zh-TW/user-api.md](docs/zh-TW/user-api.md)

## 核心特性

- **協定相容**：`POST /xiaozhi/ota/`、`POST /xiaozhi/ota/activate`、WebSocket JSON 控制訊息與二進位音訊（`v1` 裸 Opus、`v2` 時間戳標頭、`v3` 輕量標頭）、雙版本 MCP（`2026-07-28` / `2024-11-05`）。
- **本機語音（中文 / 英語 / 日語）**：
  - 語音辨識（ASR）：**FunASR**（本機 Python Worker）
  - 語音合成（TTS）：**Piper TTS**（預設語音：**Xiao Ya**，支援使用者自行選擇）
- **OpenAI 相容大型語言模型介面**：串流呼叫 `/v1/chat/completions`，統一透過 `config.json`（`llm.baseUrl`、`llm.apiKey`、`llm.model`）設定。
- **多廠商硬體選擇**：`all`（預設，同時使用全部可用裝置）、`auto`（智慧降級選擇最佳單裝置），或顯式/帶索引指定（如 `npu`、`gpu:1`、`npu:0,gpu:1`，不可用即報錯退出）。
- **相容 Alpine Linux 與 musl libc**：純 Node.js ESM，保留 Go 風格目錄結構與 `pkg_Func` 命名規範。

## 快速開始

### 環境需求
- Node.js **> 22**（推薦 **26**，已於 `v26.13.0` 驗證）
- `ffmpeg`（用於 Opus 與 PCM 轉換）
- Python 3.10+（用於本機 FunASR / Piper / OpenVINO Worker）
- Windows 下需使用 **MSYS2** 執行 `scripts/build.sh` 與 `scripts/test.sh`

### 1. 設定
複製 `config.example.json` 為 `config.json` 並填寫 OpenAI 相容介面資訊：

```sh
cp config.example.json config.json
```

### 2. 編譯檢查與測試

```sh
bash scripts/build.sh
bash scripts/test.sh
```

### 3. 啟動服務端

```sh
node cmd/server/main.js
```

### 4. 啟動本機 AI Worker

```sh
python -m pip install -r pkg/ai_worker/requirements.txt
sh pkg/ai_worker/scripts/test.sh
python pkg/ai_worker/internal/worker.py
```

## 使用 Xiaozhi-ai.exe 測試

將用戶端的 OTA 位址指向 `http://127.0.0.1:27321/xiaozhi/ota/`（或直接將 WebSocket 位址指向 `ws://127.0.0.1:27321/xiaozhi/v1/`）。
