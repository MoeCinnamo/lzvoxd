#!/bin/sh
set -eu

# Unified test script for lzvoxd (POSIX sh, musl/Alpine friendly).
# On Windows, execute via MSYS2.

echo "[INFO] Running Node.js unit tests"
node --test tests/*.test.js
echo "[INFO] All tests passed"
