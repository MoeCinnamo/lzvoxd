# lzvoxd（智声）アーキテクチャとディレクトリ構成

## 1. ディレクトリ構成（Go スタイル）

```text
xiaozhi-server-node/
├── AGENTS.md                 # 凍結済みエンジニアリング規約（英語）
├── DECISIONS.md              # アーキテクチャ決定記録
├── README.md                 # 英語 README
├── README_zh-CN.md           # 簡体字中国語 README
├── README_zh-TW.md           # 繁体字中国語 README
├── README_ja-JP.md           # 日本語 README
├── package.json              # Node.js ESM マニフェスト（最小依存）
├── config.example.json       # 統一設定テンプレート（config.json にコピー）
├── cmd/
│   └── server/
│       └── main.js           # app_Run を呼び出す CLI エントリポイント
├── internal/
│   ├── app/
│   │   └── app.js            # HTTP OTA + WebSocket サーバー管理
│   ├── asr/
│   │   └── asr.js            # ローカル FunASR Worker クライアント（中/英/日）
│   ├── audio/
│   │   └── audio.js          # ffmpeg 経由の Opus <-> PCM 変換
│   ├── config/
│   │   └── config.js         # Env / JSON / CLI 設定読み込みと検証
│   ├── hardware/
│   │   └── hardware.js       # NPU (OpenVINO) -> GPU -> CPU 選択・フォールバック
│   ├── llm/
│   │   └── llm.js            # OpenAI 互換ストリーミングクライアント
│   ├── logger/
│   │   └── logger.js         # 標準 [INFO] / [WARN] / [ERROR] ロガー
│   ├── protocol/
│   │   ├── mcp.js            # デュアルバージョン MCP（2026-07-28 / 2024-11-05）
│   │   ├── ota.js            # HTTP OTA クエリ・アクティベーション処理
│   │   └── packet.js         # バイナリプロトコル v1 / v2 / v3 パケット処理
│   ├── session/
│   │   └── session.js        # 単一デバイス会話ステートマシン
│   └── tts/
│       └── tts.js            # ローカル Piper TTS クライアント（既定: Xiao Ya）
├── docs/
│   ├── en/architecture.md
│   ├── zh-CN/architecture.md
│   ├── zh-TW/architecture.md
│   └── ja-JP/architecture.md
├── pkg/
│   └── ai_worker/
│       ├── hardware.py       # OpenVINO NPU -> GPU -> CPU 検出・フォールバック
│       ├── requirements.txt  # Python Worker 依存パッケージ
│       └── worker.py         # メインプロセス管理のローカル HTTP Worker（/health, /asr, /tts）
├── scripts/
│   ├── build.sh              # 統一ビルドチェックスクリプト（Windows は MSYS2）
│   └── test.sh               # 統一テストスクリプト（Windows は MSYS2）
└── tests/                    # Node.js 組み込みテストランナーによる単体テスト
```

## 2. ハードウェア優先順と musl libc 互換性

- 既定の選択順序：`NPU (OpenVINO)` → `GPU` → `CPU`
- 純 Node.js ESM（実行時依存は `ws` のみ）で glibc 専用ネイティブアドオンを回避。
- ビルド・テストスクリプトは POSIX `#!/bin/sh`（Windows では MSYS2 経由で実行）。
