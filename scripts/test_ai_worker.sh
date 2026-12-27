#!/bin/sh
set -eu

# Independent test & coverage script for pkg/ai_worker.
# Outputs coverage reports to build_test/ai_worker_coverage/ when coverage.py is installed.

if command -v python3 >/dev/null 2>&1; then
  PY=python3
elif command -v python >/dev/null 2>&1; then
  PY=python
else
  echo "[ERROR] Python interpreter not found" >&2
  exit 1
fi

mkdir -p build_test/ai_worker_coverage

if [ "${COVERAGE:-0}" = "1" ] && "$PY" -m coverage --version >/dev/null 2>&1; then
  echo "[INFO] Running pkg/ai_worker unit tests with coverage"
  "$PY" -m coverage run --source=pkg/ai_worker -m unittest discover -s pkg/ai_worker -p "test_*.py" -v
  "$PY" -m coverage xml -o build_test/ai_worker_coverage/coverage.xml
  "$PY" -m coverage report
else
  echo "[INFO] Running pkg/ai_worker unit tests"
  "$PY" -m unittest discover -s pkg/ai_worker -p "test_*.py" -v
fi

echo "[INFO] pkg/ai_worker tests passed"
