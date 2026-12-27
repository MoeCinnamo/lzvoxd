# lzvoxd（智聲）架構與目錄結構

## 1. 目錄結構（保留 Go 風格）

```text
xiaozhi-server-node/
├── AGENTS.md                 # 固化工程規範（英文，禁止修改）
├── DECISIONS.md              # 架構決策紀錄
├── README.md                 # 英文 README
├── README_zh-CN.md           # 簡體中文 README
├── README_zh-TW.md           # 繁體中文 README
├── README_ja-JP.md           # 日文 README
├── package.json              # Node.js ESM 清單（最小相依）
├── config.example.json       # 統一設定範本（複製為 config.json）
├── cmd/
│   └── server/
│       └── main.js           # 命令列進入點，呼叫 app_Run
├── internal/
│   ├── app/
│   │   └── app.js            # HTTP OTA + WebSocket 服務生命週期
│   ├── asr/
│   │   └── asr.js            # 本機 FunASR Worker 用戶端（中/英/日）
│   ├── audio/
│   │   └── audio.js          # 基於 ffmpeg 的 Opus <-> PCM 轉換
│   ├── config/
│   │   └── config.js         # Env / JSON / CLI 設定載入與驗證
│   ├── hardware/
│   │   └── hardware.js       # NPU (OpenVINO) -> GPU -> CPU 選擇與降級
│   ├── llm/
│   │   └── llm.js            # OpenAI 相容串流對話用戶端
│   ├── logger/
│   │   └── logger.js         # 標準 [INFO] / [WARN] / [ERROR] 日誌
│   ├── protocol/
│   │   ├── mcp.js            # 雙版本 MCP（2026-07-28 / 2024-11-05）
│   │   ├── ota.js            # HTTP OTA 查詢與啟用處理
│   │   └── packet.js         # 二進位協定 v1 / v2 / v3 封包與解包
│   ├── session/
│   │   └── session.js        # 單裝置會話狀態機
│   └── tts/
│       └── tts.js            # 本機 Piper TTS 用戶端（預設 Xiao Ya）
├── docs/
│   ├── en/architecture.md
│   ├── zh-CN/architecture.md
│   ├── zh-TW/architecture.md
│   └── ja-JP/architecture.md
├── pkg/
│   └── ai_worker/
│       ├── hardware.py       # OpenVINO NPU -> GPU -> CPU 偵測與降級
│       ├── requirements.txt  # Python Worker 相依清單
│       └── worker.py         # 主程式託管的本機 HTTP Worker（/health、/asr、/tts）
├── scripts/
│   ├── build.sh              # 統一編譯檢查腳本（Windows 使用 MSYS2）
│   └── test.sh               # 統一測試腳本（Windows 使用 MSYS2）
└── tests/                    # Node.js 內建測試套件
```

## 2. 硬體降級鏈與 musl libc 相容性

- 預設硬體選擇順序：`NPU (OpenVINO)` → `GPU` → `CPU`。
- 純 Node.js ESM（僅 `ws` 一個執行期相依），避免 glibc 專屬原生擴充模組。
- 編譯與測試腳本採用 POSIX `#!/bin/sh`（Windows 下透過 MSYS2 執行）。
