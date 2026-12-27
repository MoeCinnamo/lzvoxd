import assert from "node:assert/strict";
import test from "node:test";

import { config_Load } from "../../internal/config/config.js";

test("black-box: config.example.json exposes unified defaults and port linkage", () => {
  const cfg = config_Load(["--config", "config.example.json"]);
  assert.equal(cfg.host, "0.0.0.0");
  assert.equal(cfg.port, 8000);
  assert.equal(cfg.aiWorkerHost, "127.0.0.1");
  assert.equal(cfg.aiWorkerPort, 8001);
  assert.equal(cfg.aiWorkerUrl, "http://127.0.0.1:8001");
  assert.equal(cfg.ttsVoice, "zh_CN-huayan-medium");
  assert.equal(cfg.asrLanguage, "zh");
  assert.equal(cfg.llmApiMode, "responses");
});
