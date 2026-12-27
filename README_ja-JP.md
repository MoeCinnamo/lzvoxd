# lzvoxd（智声）

[xiaozhi-esp32](https://github.com/78/xiaozhi-esp32) プロトコル（`HTTP OTA`、`WebSocket v1/v2/v3`、デュアルバージョン `MCP`）に対応した軽量・単一デバイス向け Node.js バックエンドです。

言語：[English](README.md) | [简体中文](README_zh-CN.md) | [繁體中文](README_zh-TW.md) | [日本語](README_ja-JP.md)

ドキュメント：
- アーキテクチャとディレクトリ構成：[docs/ja-JP/architecture.md](docs/ja-JP/architecture.md)

## 主な機能

- **プロトコル互換**：`POST /xiaozhi/ota/`、`POST /xiaozhi/ota/activate`、WebSocket JSON 制御とバイナリ音声（`v1` 生 Opus、`v2` タイムスタンプ付き、`v3` 軽量ヘッダー）、デュアルバージョン MCP（`2026-07-28` / `2024-11-05`）。
- **ローカル音声処理（中国語 / 英語 / 日本語）**：
  - 音声認識（ASR）：**FunASR**（ローカル Python Worker）
  - 音声合成（TTS）：**Piper TTS**（既定音声：**Xiao Ya**、ユーザー選択可能）
- **OpenAI 互換 LLM API**：`LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL` で設定するストリーミング `/v1/chat/completions` クライアント。
- **ハードウェア自動フォールバック**：`NPU (OpenVINO) -> GPU -> CPU` の順で自動選択し、ユーザー指定（`HARDWARE_MODE=auto|npu|gpu|cpu`）にも対応。
- **Alpine Linux / musl libc 対応**：純 Node.js ESM、Go スタイル構成と `pkg_Func` 命名規則を採用。

## クイックスタート

### 動作要件
- Node.js 20+（Node.js `v26.13.0` で検証済み）
- `ffmpeg`（Opus / PCM 変換用）
- Python 3.10+（ローカル FunASR / Piper / OpenVINO Worker 用）
- Windows では **MSYS2** から `scripts/build.sh` および `scripts/test.sh` を実行してください

### 1. 設定

```sh
cp config.example.json config.json
```

### 2. ビルドチェックとテスト

```sh
bash scripts/build.sh
bash scripts/test.sh
```

### 3. サーバー起動

```sh
node cmd/server/main.js
```

### 4. ローカル AI Worker 起動

```sh
python -m pip install -r scripts/ai_worker/requirements.txt
python scripts/ai_worker/worker.py
```

## Xiaozhi-ai.exe でのテスト

クライアントの OTA URL を `http://127.0.0.1:8000/xiaozhi/ota/`（または WebSocket URL を `ws://127.0.0.1:8000/xiaozhi/v1/`）に設定してください。
