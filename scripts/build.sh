#!/bin/sh
set -eu

# Unified build/check script for lzvoxd (POSIX sh, musl/Alpine friendly).
# On Windows, execute via MSYS2.
# Set BUILD_SEA=1 to generate the single-executable bundle metadata (Node.js SEA).

echo "[INFO] Checking Node.js availability"
if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] node is not installed or not in PATH" >&2
  exit 1
fi

NODE_VER=$(node -v)
NODE_MAJOR=$(echo "$NODE_VER" | sed -E 's/^v([0-9]+).*/\1/')
echo "[INFO] Using Node.js ${NODE_VER}"
if [ "$NODE_MAJOR" -le 22 ]; then
  echo "[ERROR] Node.js > 22 is required (recommended: 26), got ${NODE_VER}" >&2
  exit 1
fi

echo "[INFO] Running syntax checks on Node.js ESM modules"
for file in cmd/server/*.js internal/*/*.js tests/*/*.js; do
  if [ -f "$file" ]; then
    node --check "$file"
  fi
done

if command -v python3 >/dev/null 2>&1; then
  PY=python3
elif command -v python >/dev/null 2>&1; then
  PY=python
else
  PY=""
fi

if [ -n "$PY" ]; then
  echo "[INFO] Running syntax checks on Python AI worker"
  "$PY" -m py_compile \
    pkg/ai_worker/__init__.py \
    pkg/ai_worker/include/__init__.py \
    pkg/ai_worker/internal/__init__.py \
    pkg/ai_worker/internal/hardware.py \
    pkg/ai_worker/internal/worker.py \
    pkg/ai_worker/internal/hardware_test.py \
    pkg/ai_worker/tests/worker_test.py
else
  echo "[WARN] Python not found; skipped AI worker syntax check"
fi

if [ "${BUILD_SEA:-0}" = "1" ]; then
  mkdir -p build
  echo "[INFO] Preparing Node.js SEA config in build/sea-config.json"
  cat > build/sea-config.json <<'EOF'
{
  "main": "build/lzvoxd.cjs",
  "output": "build/sea-prep.blob",
  "disableExperimentalSEAWarning": true
}
EOF
  echo "[INFO] To produce a UPX-safe statically linked single executable:"
  echo "[INFO]   1. Bundle cmd/server/main.js -> build/lzvoxd.cjs"
  echo "[INFO]   2. node --experimental-sea-config build/sea-config.json"
  echo "[INFO]   3. Compress base static node binary with upx BEFORE injecting sea-prep.blob"
  echo "[INFO]   4. Inject build/sea-prep.blob with postject into build/lzvoxd"
fi

echo "[INFO] Build check completed successfully"
