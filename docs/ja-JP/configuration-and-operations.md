# 設定・ログ・テスト・運用

対象：`cmd/server/main.js`、`internal/config/config.js`、`internal/logger/logger.js`、`scripts/build.sh`、`scripts/test.sh`、`tests/`、`.github/workflows/`。

## 1. CLI エントリポイント（`cmd/server/main.js`）

- `config_Load(process.argv.slice(2))` を呼び出し。
- `--help` / `-h` 指定時はヘルプを表示して終了。
- `app_Run(config)` を起動し、`SIGINT` / `SIGTERM` で `app.close()`（セッション・WebSocket・HTTP サーバーの終了と管理対象 AI Worker への `SIGTERM` 送信）を実行。
- 起動時の致命的エラーは `[ERROR] ` を出力し終了コード `1` で終了。

## 2. 設定管理（`internal/config/config.js`）

`config.json` と CLI フラグ上書きのみを読み込みます（**環境変数は読み込みません**）。

### 基準ディレクトリ解決（`config_ResolveExecDir`）
- スタンドアロン実行ファイル（`path.basename(process.execPath)` が `node` / `node.exe` 以外）：`path.dirname(process.execPath)`。
- `node` / `node.exe` によるスクリプト実行：`process.cwd()`。

既定の `config.json` が存在しない場合は既定値を使用します。`--config <path>` を明示指定してファイルが存在しない場合は例外を投げます。

### `config.json` キーと CLI フラグ

| JSON キー | 既定値 | CLI フラグ | 検証 / 備考 |
| --- | --- | --- | --- |
| `host` | `"0.0.0.0"` | `--host` | バインドアドレス |
| `port` | `27321` | `--port` | 整数 `1..65535` |
| `wsPath` | `"/xiaozhi/v1/"` | `--ws-path` | 末尾の余分な `/` を正規化 |
| `wsPublicUrl` | `""` | `--ws-url` | OTA 返却の WebSocket URL を上書き |
| `authToken` | `""` | `--token` | 任意の WS Bearer 認証トークン |
| `protocolVersion` | `1` | — | `1`, `2`, `3` |
| `timezoneOffset` | `480` | — | OTA `server_time` のオフセット（分） |
| `hardwareMode` | `"auto"` | `--hardware` | `auto`, `npu`, `gpu`, `cpu` |
| `aiWorkerAutoStart` | `true` | — | 明示的に `false` の場合のみ無効 |
| `pythonBin` | `""` | — | Python 実行ファイル指定（空時は `python3`, `python`） |
| `aiWorkerHost` | `"127.0.0.1"` | — | `aiWorkerUrl` 未指定時に使用 |
| `aiWorkerPort` | `27322` | — | `aiWorkerUrl` 未指定時に使用 |
| `aiWorkerUrl` | `""` | `--worker-url` | 既定 `http://<aiWorkerHost>:<aiWorkerPort>` |
| `asr.language` | `"auto"` | `--lang` | `auto`, `zh`, `en`, `ja` |
| `asr.model` | `"iic/SenseVoiceSmall"` | — | FunASR モデル名 |
| `tts.voice` | `"xiao_ya"` | `--voice` | 既定の Piper ボイス |
| `tts.language` | `"zh"` | `--tts-lang` | `zh`, `en`, `ja` |
| `tts.sampleRate` | `24000` | — | 目標 TTS サンプルレート（Hz） |
| `tts.modelPath` | `""` | — | 明示 `.onnx` モデルパス |
| `tts.piperBin` | `"piper"` | — | Piper CLI 実行ファイル |
| `llm.baseUrl` | `"https://api.openai.com/v1"` | `--llm-base-url` | 末尾 `/` を除去 |
| `llm.apiKey` | `""` | `--llm-api-key` | 任意の Bearer API キー |
| `llm.model` | `"gpt-4o-mini"` | `--llm-model` | モデル名 |
| `llm.systemPrompt` | XiaoZhi 既定プロンプト | — | 初期 `system` メッセージ |
| `llm.timeoutMs` | `60000` | — | 既定リクエストタイムアウト（ms） |
| `llm.temperature` | `0.7` | — | 生成温度 |
| `audio.ffmpegPath` | `"ffmpeg"` | — | `ffmpeg` 実行ファイル |
| `audio.frameDurationMs` | `60` | — | Opus フレーム長（ms） |
| `audio.inputSampleRate` | `16000` | — | 入力サンプルレート（Hz） |
| `audio.outputSampleRate` | `24000` | — | 出力サンプルレート（Hz） |

## 3. ロガー（`internal/logger/logger.js`）

エクスポート：`logger_Debug`、`logger_Info`、`logger_Warn`、`logger_Error`。

形式：`<yyyy-MM-dd HH:mm:ss> <プレフィックス><メッセージ>[ | <詳細>]`
- `[DEBUG] ` / `[INFO] ` / `[WARN] ` は `stdout` へ出力。
- `[ERROR] ` は `stderr` へ出力。
- 運用ログは英語で統一し、`Error` オブジェクトは `detail.message` を出力。

## 4. ビルド・テスト・SEA パッケージング

Windows では **MSYS2** 経由でシェルスクリプトを実行してください。

### `scripts/build.sh`
1. Node.js **> 22**（推奨 **26**）を確認。
2. `cmd/server/*.js`、`internal/*/*.js`、`tests/*/*.js` に対し `node --check` を実行。
3. `python3` / `python` がある場合、`pkg/ai_worker/hardware.py` と `pkg/ai_worker/worker.py` に `py_compile` を実行（未導入時は `[WARN] `）。
4. `BUILD_SEA=1` で `build/sea-config.json`（`build/lzvoxd.cjs` → `build/sea-prep.blob`）を生成。UPX 対応の静的単一実行ファイルを作る際は、`postject` 注入**前**に静的ベース `node` バイナリを圧縮してください。

### `scripts/test.sh`
Node.js 組み込みテストランナー（`node --test`）を使用：
- **ホワイトボックステスト**（内部パッケージと同階層）：
  - `internal/audio/audio.test.js`
  - `internal/config/config.test.js`
  - `internal/hardware/hardware.test.js`
  - `internal/llm/llm.test.js`
  - `internal/protocol/mcp.test.js`
  - `internal/protocol/packet.test.js`
- **ブラックボックステスト**（`tests/` 配下）：
  - `tests/config/config.test.js`
  - `tests/server/server.test.js`
- `build_test/` を作成し、`COVERAGE=1` 時は `build_test/coverage/lcov.info` に LCOV レポートを出力。

## 5. CI/CD ワークフロー（`.github/workflows/`）

- **`ci.yml`**（`main`, `master`, `feature/**`, `fix/**` への push および `main`/`master` 向け PR）：
  - `test-and-coverage`（`ubuntu-latest`, Node `26`, Python `3.12`）：`npm ci` → `sh scripts/build.sh` → `COVERAGE=1 sh scripts/test.sh` → `build_test/coverage/` を `lzvoxd-coverage-report` としてアップロード（30 日保持）。
  - `alpine-musl-compat`（`node:26-alpine` コンテナ）：`npm ci` → `sh scripts/build.sh` → `sh scripts/test.sh`。
- **`release.yml`**（`v*` タグ push 時）：
  - `ubuntu-latest` でビルド検証と `COVERAGE=1` テストを実行。
  - `lzvoxd-<tag>.tar.gz` と `lzvoxd-coverage-<tag>.tar.gz` を作成・アップロードし、GitHub Release を公開。
