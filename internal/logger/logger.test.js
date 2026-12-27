import assert from "node:assert/strict";
import test from "node:test";

import { logger_Debug, logger_Error, logger_Info, logger_Warn } from "./logger.js";

test("logger writes all canonical levels to their expected streams", () => {
  const stdoutLines = [];
  const stderrLines = [];
  const originalStdoutWrite = process.stdout.write;
  const originalStderrWrite = process.stderr.write;

  process.stdout.write = (line) => {
    stdoutLines.push(String(line));
    return true;
  };
  process.stderr.write = (line) => {
    stderrLines.push(String(line));
    return true;
  };

  try {
    logger_Debug("debug message");
    logger_Info("info message");
    logger_Warn("warning message");
    logger_Error("error message");
  } finally {
    process.stdout.write = originalStdoutWrite;
    process.stderr.write = originalStderrWrite;
  }

  assert.match(stdoutLines.join(""), /\[DEBUG\] debug message/);
  assert.match(stdoutLines.join(""), /\[INFO\] info message/);
  assert.match(stdoutLines.join(""), /\[WARN\] warning message/);
  assert.doesNotMatch(stdoutLines.join(""), /\[ERROR\]/);
  assert.match(stderrLines.join(""), /\[ERROR\] error message/);
});
