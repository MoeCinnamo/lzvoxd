#!/bin/sh
set -eu

# Unified build/check script for lzvoxd (POSIX sh, musl/Alpine friendly).
# On Windows, execute via MSYS2.

echo "[INFO] Checking Node.js availability"
if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] node is not installed or not in PATH" >&2
  exit 1
fi

NODE_VER=$(node -v)
echo "[INFO] Using Node.js ${NODE_VER}"

# Check JavaScript syntax across cmd/ and internal/
echo "[INFO] Running syntax checks on Node.js ESM modules"
for file in cmd/server/*.js internal/*/*.js tests/*.test.js; do
  if [ -f "$file" ]; then
    node --check "$file"
  fi
done

# Check Python AI worker syntax when python3/python is available
if command -v python3 >/dev/null 2>&1; then
  PY=python3
elif command -v python >/dev/null 2>&1; then
  PY=python
else
  PY=""
fi

if [ -n "$PY" ]; then
  echo "[INFO] Running syntax checks on Python AI worker"
  "$PY" -m py_compile scripts/ai_worker/hardware.py scripts/ai_worker/worker.py
else
  echo "[WARN] Python not found; skipped AI worker syntax check"
fi

echo "[INFO] Build check completed successfully"
