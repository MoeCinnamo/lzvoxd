#!/bin/sh
set -eu

# Unified test script for lzvoxd (POSIX sh, musl/Alpine friendly).
# White-box tests: internal/*/*.test.js
# Black-box tests: tests/*/*.test.js
# On Windows, execute via MSYS2.

echo "[INFO] Running Go-style white-box and black-box tests"
if [ "${COVERAGE:-0}" = "1" ]; then
  mkdir -p coverage
  node --test --experimental-test-coverage \
    --test-reporter=spec \
    --test-reporter-destination=stdout \
    --test-reporter=lcov \
    --test-reporter-destination=coverage/lcov.info \
    internal/*/*.test.js tests/*/*.test.js
  echo "[INFO] Coverage report written to coverage/lcov.info"
else
  node --test internal/*/*.test.js tests/*/*.test.js
fi
echo "[INFO] All tests passed"
