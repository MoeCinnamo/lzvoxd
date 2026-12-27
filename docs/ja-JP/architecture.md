# lzvoxd（智声）アーキテクチャとディレクトリ構成

関連ドキュメント：
- プロトコル・セッション：[protocol.md](protocol.md)
- 音声・AI クライアント・Python Worker：[audio-and-ai.md](audio-and-ai.md)
- 設定・ログ・テスト・運用：[configuration-and-operations.md](configuration-and-operations.md)

## 1. ディレクトリ構成

```text
xiaozhi-server-node/
├── .github/
│   └── workflows/
│       ├── ci.yml                # Ubuntu ビルド/テスト/カバレッジ + node:26-alpine musl 検証
│       └── release.yml           # Tag (v*) 検証と GitHub Release パッケージング
├── AGENTS.md                     # 凍結済みエンジニアリング規約（英語）
├── DECISIONS.md                  # アーキテクチャ決定記録
├── SECURITY.md                   # セキュリティポリシー
├── README.md                     # 英語 README
├── README_zh-CN.md               # 簡体字中国語 README
├── README_zh-TW.md               # 繁体字中国語 README
├── README_ja-JP.md               # 日本語 README
├── package.json                  # Node.js ESM マニフェスト（Node > 22、実行時依存は ws のみ）
├── config.example.json           # 統一設定テンプレート（config.json にコピー）
├── cmd/
│   └── server/
│       └── main.js               # 設定読み込みと app_Run を呼び出す CLI エントリポイント
├── internal/
│   ├── app/
│   │   └── app.js                # HTTP サーバー、WS アップグレード認証、AI Worker 管理
│   ├── asr/
│   │   └── asr.js                # ローカル FunASR Worker クライアント（/asr、中/英/日）
│   ├── audio/
│   │   ├── audio.js              # ffmpeg Opus <-> PCM ブリッジ + 純 JS Ogg/Opus フレーミング
│   │   └── audio.test.js         # ホワイトボックス単体テスト
│   ├── config/
│   │   ├── config.js             # config.json（実行ファイル階層）+ CLI 上書き・検証
│   │   └── config.test.js        # ホワイトボックス単体テスト
│   ├── hardware/
│   │   ├── hardware.js           # NPU (OpenVINO) -> GPU -> CPU 選択・フォールバック
│   │   └── hardware.test.js      # ホワイトボックス単体テスト
│   ├── llm/
│   │   ├── llm.js                # OpenAI 互換 SSE ストリーミング & 文分割
│   │   └── llm.test.js           # ホワイトボックス単体テスト
│   ├── logger/
│   │   └── logger.js             # 標準 [DEBUG] / [INFO] / [WARN] / [ERROR] 英語ロガー
│   ├── protocol/
│   │   ├── mcp.js                # デュアルバージョン MCP（2026-07-28 / 2024-11-05）
│   │   ├── mcp.test.js           # ホワイトボックス単体テスト
│   │   ├── ota.js                # HTTP OTA クエリ・自動アクティベーション処理
│   │   ├── packet.js             # バイナリプロトコル v1 / v2 / v3 パケット処理
│   │   └── packet.test.js        # ホワイトボックス単体テスト
│   ├── session/
│   │   └── session.js            # 単一デバイス会話ステートマシン
│   └── tts/
│       └── tts.js                # ローカル Piper TTS クライアント（/tts、既定: xiao_ya）
├── docs/
│   ├── en/                       # architecture.md, protocol.md, audio-and-ai.md, configuration-and-operations.md
│   ├── zh-CN/                    # architecture.md, protocol.md, audio-and-ai.md, configuration-and-operations.md
│   ├── zh-TW/                    # architecture.md, protocol.md, audio-and-ai.md, configuration-and-operations.md
│   └── ja-JP/                    # architecture.md, protocol.md, audio-and-ai.md, configuration-and-operations.md
├── pkg/
│   └── ai_worker/
│       ├── __init__.py           # include/ からの公開再エクスポート
│       ├── include/
│       │   └── __init__.py       # メインプロジェクト向け公開インタフェース
│       ├── internal/
│       │   ├── __init__.py
│       │   ├── hardware.py       # マルチベンダー NPU/GPU/CPU 検出とインデックス指定
│       │   ├── hardware_test.py  # ホワイトボックス単体テスト
│       │   └── worker.py         # メインプロセス管理のローカル HTTP Worker（/health, /asr, /tts）
│       ├── tests/
│       │   └── worker_test.py    # include/ 経由のブラックボックステスト
│       ├── scripts/
│       │   └── test.sh           # 独立テスト・カバレッジスクリプト
│       └── requirements.txt      # Python Worker 依存パッケージ
├── scripts/
│   ├── build.sh                  # POSIX 構文チェック・SEA 設定スクリプト（Windows は MSYS2）
│   └── test.sh                   # POSIX ホワイト/ブラックボックステスト（Windows は MSYS2）
└── tests/
    ├── config/
    │   └── config.test.js        # ブラックボックス設定テスト
    └── server/
        └── server.test.js        # ブラックボックス HTTP OTA / WebSocket テスト
```

生成ディレクトリ（コミット対象外）：
- `build/` — Node.js SEA 設定・パッケージ成果物（`BUILD_SEA=1`）。
- `build_test/` — テスト出力およびカバレッジレポート（`COVERAGE=1` 時に `build_test/coverage/lcov.info` を出力）。

## 2. エンドポイント一覧

### メインサーバー（`internal/app/app.js`、既定 `0.0.0.0:27321`）

| パス | メソッド / プロトコル | 説明 |
| --- | --- | --- |
| `/health` | `GET` (HTTP) | `status`、`service`、選択された `hardware`、`workerOnline`、`voice` を返却。 |
| `/xiaozhi/ota`, `/xiaozhi/ota/` | `GET` / `POST` (HTTP) | `GET` は稼働確認、`POST` は `websocket`（`url`, `token`, `version`）、`server_time`、`firmware` を返却（`mqtt` を省略し WebSocket を選択させる）。 |
| `/xiaozhi/ota/activate` | `POST` (HTTP) | 単一デバイスローカルモードで即時自動有効化（`device_id: 1`）。 |
| `/xiaozhi/v1/`（`wsPath` で変更可） | WebSocket | 単一デバイス音声・MCP チャネル。`authToken` 設定時は `Authorization: Bearer <authToken>` を検証し、新規接続で既存セッションを置換。 |

### ローカル AI Worker（`pkg/ai_worker/internal/worker.py`、既定 `127.0.0.1:27322`）

| パス | メソッド | 説明 |
| --- | --- | --- |
| `/health` | `GET` | `available_devices`、`selected_device`、`fallback`、`default_voice`、対応言語（`zh`, `en`, `ja`）を返却。 |
| `/asr` | `POST` | `{ audio_b64, language, model, hardware_mode }` を受け取り、FunASR で `{ text, language, device }` を返却。 |
| `/tts` | `POST` | `{ text, voice, language, sample_rate }` を受け取り、Piper TTS CLI で `audio/wav`（`X-Sample-Rate` / `X-Voice` ヘッダー付き）を返却。 |

## 3. 管理対象 AI Worker のライフサイクル

`aiWorkerAutoStart` が `false` でない場合（`internal/app/app.js`）：
1. `${aiWorkerUrl}/health` を確認（タイムアウト 800 ms）。稼働中であれば再利用。
2. `pkg/ai_worker/worker.py` を `config.baseDir` 優先で探索し、なければリポジトリルートへフォールバック。
3. `config.pythonBin` があれば使用し、未指定時は `python3` → `python` の順で `worker.py --config <configPath> --host <workerHost> --port <workerPort>` を起動。
4. Worker の stdout/stderr を転送し、最大 5 秒間 `/health` をポーリング。
5. `SIGINT` / `SIGTERM` による終了時に管理対象 Worker へ `SIGTERM` を送信。

Piper TTS のモデル探索順：`tts.modelPath` が指定されていれば優先し、未指定時は `pkg/ai_worker/models/<voice>.onnx` を使用。

## 4. データフローとバイナリフレーム形式

1. **OTA 検出**：デバイスが `POST /xiaozhi/ota/` を呼び出し、`ota_HandleRequest` が WebSocket URL（`wsPublicUrl` 優先、未指定時は `Host` + `wsPath`）、任意トークン、プロトコルバージョン、`server_time` を返却。
2. **WebSocket ハンドシェイク**：`wsPath` に接続して `hello`（`version` `1 | 2 | 3` の交渉に対応）を送信 → サーバーが `session_id` と `audio_params`（`opus`, `audio.outputSampleRate`, 1ch, `audio.frameDurationMs`）付きで `hello` を返信。
3. **任意 MCP ウォームアップ**：`hello.features.mcp` が真の場合、`mcp_Warmup` が `server/discover`（`2026-07-28`）を送信。`-32601` エラー時は `initialize`（`2024-11-05`）へフォールバックし、最大 10 ページまで `tools/list` を取得。
4. **音声ターン**：
   - `listen`（`state: "start"`）で進行中の出力をキャンセルし、受信バイナリ Opus フレームをバッファ（`state: "detect"` はウェイクワードをログ出力）。
   - バイナリフレーム（`internal/protocol/packet.js`）：
     - `v1`: 生の Opus ペイロード。
     - `v2`: 16 バイトヘッダー（`uint16` version, `uint16` type, `uint32` reserved, `uint32` timestamp, `uint32` payload size）+ ペイロード。
     - `v3`: 4 バイトヘッダー（`uint8` type, `uint8` reserved, `uint16` payload size）+ ペイロード。
   - `listen`（`state: "stop"`）受信後、`internal/audio` が生 Opus フレームを最小 Ogg/Opus コンテナ（CRC32 付き）にラップし、`ffmpeg` で 16 kHz モノラル WAV にデコードして `/asr`（FunASR）へ送信。
   - `stt` テキスト、`llm` 感情（`happy`）、`tts`（`start`）を送信し、`POST ${llm.baseUrl}/chat/completions` を SSE ストリーミング。
   - `llm_SplitSentences` で文が確定するごとに `tts`（`sentence_start`）を送信し、`/tts`（Piper TTS）で WAV を生成、`ffmpeg` で Opus へエンコードして Ogg から生フレームを抽出・配信。
   - 中断なく完了した場合は `tts`（`state: "stop"`）を送信。
5. **中断処理**：`abort`（または次の `listen` `start`）受信時に `AbortController.abort()` を呼び出し、TTS 出力を即時停止。

## 5. 設定と CLI 上書き

`internal/config/config.js` は `config.json` と CLI フラグのみから設定を読み込みます（環境変数は読み込みません）：
- **基準ディレクトリ解決（`config_ResolveExecDir`）**：
  - スタンドアロン実行ファイル：`path.dirname(process.execPath)`
  - `node` / `node.exe` によるスクリプト実行：`process.cwd()`
- **検証ルール（`config_Validate`）**：
  - `port`: 整数 `1..65535`
  - `hardwareMode`: `all`（既定）、`auto`、またはカンマ区切りの `npu[:N]`、`gpu[:N]`、`cpu[:N]`
  - `asr.language`: `auto | zh | en | ja`
  - `tts.language`: `zh | en | ja`
  - `protocolVersion`: `1 | 2 | 3`
- **`config.json` 主な項目**：
  - サーバー：`host`, `port`, `wsPath`, `wsPublicUrl`, `authToken`, `protocolVersion`, `timezoneOffset`
  - ハードウェア / Worker：`hardwareMode`, `aiWorkerAutoStart`, `pythonBin`, `aiWorkerHost`, `aiWorkerPort`, `aiWorkerUrl`
  - `asr`: `language`（`auto`）, `model`（`iic/SenseVoiceSmall`）
  - `tts`: `voice`（`xiao_ya`）, `language`（`zh`）, `sampleRate`（`24000`）, `modelPath`, `piperBin`（`piper`）
  - `llm`: `baseUrl`（`https://api.openai.com/v1`）, `apiKey`, `model`（`gpt-4o-mini`）, `systemPrompt`, `timeoutMs`（`60000`）, `temperature`（`0.7`）
  - `audio`: `ffmpegPath`（`ffmpeg`）, `frameDurationMs`（`60`）, `inputSampleRate`（`16000`）, `outputSampleRate`（`24000`）
- **`config_Load` がサポートする CLI フラグ**：
  - `--help` / `-h` に表示：`--config`, `--host`, `--port`, `--hardware`, `--voice`, `--lang`, `--worker-url`
  - その他の対応フラグ：`--ws-path`, `--ws-url`, `--token`, `--tts-lang`, `--llm-base-url`, `--llm-api-key`, `--llm-model`

## 6. ハードウェアフォールバック

`hardwareMode` が `"auto"`（`config.json` または `--hardware`）の場合の優先順：
`NPU (OpenVINO)` → `GPU` → `CPU`

明示指定の `npu` / `gpu` が利用できない場合、`internal/hardware/hardware.js` と `pkg/ai_worker/hardware.py` は `[WARN] ` ログを出力し、残りの優先順で自動フォールバックします。

注記：`pkg/ai_worker/worker.py` の `get_asr_model` では、FunASR `AutoModel` の実行デバイスを現在 `npu -> cpu`、`gpu -> cuda:0`、`cpu -> cpu` にマッピングしています。

## 7. ビルド・テスト・SEA パッケージング・CI/CD

- **ビルド／構文チェック（`scripts/build.sh`）**：
  - Node.js **> 22**（推奨 **26**）を確認。
  - `cmd/server/*.js internal/*/*.js tests/*/*.js` に対し `node --check` を実行。
  - Python があれば `pkg/ai_worker/hardware.py` と `pkg/ai_worker/worker.py` に `py_compile` を実行。
  - `BUILD_SEA=1` で `build/sea-config.json` を生成（UPX 圧縮は `postject` による `build/sea-prep.blob` 注入**前**に静的ベースバイナリへ適用）。
- **テスト（`scripts/test.sh`）**：
  - Node.js 組み込みテストランナーでホワイトボックステスト（`internal/*/*.test.js`）およびブラックボックステスト（`tests/*/*.test.js`）を実行。
  - `build_test/` を作成し、`COVERAGE=1` の場合は `build_test/coverage/lcov.info` を出力。
- **CI/CD**：
  - `.github/workflows/ci.yml`：`ubuntu-latest`（Node 26, Python 3.12）でのビルド・テスト・カバレッジ保存、および `node:26-alpine` での musl libc 互換チェック。
  - `.github/workflows/release.yml`：`v*` タグで検証と GitHub Release へのアーカイブ公開を実施。

## 8. Alpine Linux / musl libc 互換性

- 純 Node.js ESM（`"type": "module"`）。実行時依存は `ws` のみ。
- glibc 専用ネイティブ C/C++ アドオンを排除し、音声変換は `ffmpeg` サブプロセスブリッジ（`[musl-compat]`）と純 JS Ogg/Opus フレーミングで実装。
- ビルド・テストスクリプトは POSIX `#!/bin/sh`（Windows では MSYS2 経由で実行）。
