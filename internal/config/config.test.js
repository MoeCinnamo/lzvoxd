import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CONFIG_DEFAULT_AI_WORKER_PORT,
  CONFIG_DEFAULT_PORT,
  CONFIG_DEFAULT_USER_HOST,
  CONFIG_DEFAULT_USER_PORT,
  CONFIG_DEFAULT_WAKE_WORDS,
  config_Load,
  config_ResolveExecDir,
  config_Validate,
} from "./config.js";

test("config defaults use nonstandard server, user, and worker ports", () => {
  assert.equal(CONFIG_DEFAULT_PORT, 27321);
  assert.equal(CONFIG_DEFAULT_USER_HOST, "0.0.0.0");
  assert.equal(CONFIG_DEFAULT_USER_PORT, 27320);
  assert.equal(CONFIG_DEFAULT_AI_WORKER_PORT, 27322);
});

test("config_ResolveExecDir returns a valid directory", () => {
  const dir = config_ResolveExecDir();
  assert.ok(typeof dir === "string" && dir.length > 0);
});

test("config_Load loads config.example.json and applies CLI overrides", () => {
  const fromFile = config_Load(["--config", "config.example.json"]);
  assert.equal(fromFile.port, 27321);
  assert.equal(fromFile.userHost, "0.0.0.0");
  assert.equal(fromFile.userPort, 27320);
  assert.equal(fromFile.userCorsAllowAll, false);
  assert.deepEqual(fromFile.userCorsAllowOrigins, []);
  assert.equal(fromFile.aiWorkerUrl, "http://127.0.0.1:27322");
  assert.equal(fromFile.ttsVoice, "zh_CN-huayan-medium");
  assert.equal(fromFile.ttsModelRepo, "Trelis/piper-zh-cn-huayan-medium");
  assert.equal(fromFile.asrLanguage, "zh");
  assert.equal(fromFile.llmApiMode, "responses");
  assert.equal(fromFile.hardwareMode, "all");
  assert.equal(fromFile.modelSource, "modelscope");
  assert.equal(fromFile.asrModelsDir, "");
  assert.equal(fromFile.ttsModelsDir, "");
  assert.deepEqual(fromFile.wakeWords, CONFIG_DEFAULT_WAKE_WORDS);

  const overridden = config_Load([
    "--config", "config.example.json",
    "--port", "9012",
    "--hardware", "npu",
    "--voice", "xiao_ya",
    "--lang", "ja",
  ]);
  assert.equal(overridden.port, 9012);
  assert.equal(overridden.hardwareMode, "npu");
  assert.equal(overridden.asrLanguage, "ja");
});

test("config_Load supports one or multiple configured wake words", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lzvoxd-wake-words-"));
  const configPath = path.join(tempDir, "config.json");

  try {
    fs.writeFileSync(configPath, JSON.stringify({ wakeWords: ["你好，小智", "你好，小美"] }));
    assert.deepEqual(config_Load(["--config", configPath]).wakeWords, ["你好，小智", "你好，小美"]);

    fs.writeFileSync(configPath, JSON.stringify({ wakeWords: "你好，小智" }));
    assert.deepEqual(config_Load(["--config", configPath]).wakeWords, ["你好，小智"]);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("config_Load rejects missing explicit config path", () => {
  assert.throws(() => config_Load(["--config", "does-not-exist.json"]), /not found/i);
});

test("config_Validate accepts multi-device hardwareMode and rejects invalid values", () => {
  const base = config_Load(["--config", "config.example.json"]);
  assert.doesNotThrow(() => config_Validate({ ...base, hardwareMode: "npu,gpu:1" }));
  assert.doesNotThrow(() => config_Validate({ ...base, hardwareMode: "all" }));
  assert.doesNotThrow(() => config_Validate({ ...base, hardwareMode: "auto" }));
  assert.throws(() => config_Validate({ ...base, port: 0 }), /Invalid device\.port/);
  assert.throws(() => config_Validate({ ...base, userPort: 0 }), /Invalid user\.port/);
  assert.throws(() => config_Validate({ ...base, userPort: base.port }), /must differ from device\.port/);
  assert.throws(() => config_Validate({ ...base, userCorsAllowAll: "yes" }), /Invalid user\.cors\.allowAll/);
  assert.throws(() => config_Validate({ ...base, userCorsAllowOrigins: [""] }), /Invalid user\.cors\.allowOrigins/);
  assert.throws(() => config_Validate({ ...base, hardwareMode: "tpu" }), /Invalid hardwareMode/);
  assert.throws(() => config_Validate({ ...base, asrLanguage: "fr" }), /Invalid asr\.language/);
  assert.throws(() => config_Validate({ ...base, ttsLanguage: "de" }), /Invalid tts\.language/);
  assert.throws(() => config_Validate({ ...base, protocolVersion: 9 }), /Invalid protocolVersion/);
  assert.doesNotThrow(() => config_Validate({ ...base, modelSource: "huggingface" }));
  assert.throws(() => config_Validate({ ...base, modelSource: "invalid-source" }), /Invalid modelSource/);
  assert.doesNotThrow(() => config_Validate({ ...base, llmApiMode: "chat" }));
  assert.doesNotThrow(() => config_Validate({ ...base, llmApiMode: "responses" }));
  assert.throws(() => config_Validate({ ...base, llmApiMode: "auto" }), /Invalid llm\.apiMode/);
  assert.throws(() => config_Validate({ ...base, wakeWords: [] }), /Invalid wakeWords/);
});

test("config_Load automatically migrates legacy top-level host/port to device block", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lzvoxd-config-migrate-"));
  const configPath = path.join(tempDir, "config.json");

  try {
    fs.writeFileSync(
      configPath,
      JSON.stringify({ host: "127.0.0.1", port: 28001, wsPath: "/xiaozhi/v1/" })
    );
    const loaded = config_Load(["--config", configPath], tempDir);
    assert.equal(loaded.host, "127.0.0.1");
    assert.equal(loaded.port, 28001);

    const rewritten = JSON.parse(fs.readFileSync(configPath, "utf8"));
    assert.equal(Object.hasOwn(rewritten, "host"), false);
    assert.equal(Object.hasOwn(rewritten, "port"), false);
    assert.deepEqual(rewritten.device, { host: "127.0.0.1", port: 28001 });
    assert.equal(rewritten.wsPath, "/xiaozhi/v1/");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("config_Load parses user.cors settings and rejects invalid allowOrigins", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lzvoxd-cors-config-"));
  const configPath = path.join(tempDir, "config.json");

  try {
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        user: {
          cors: {
            allowAll: true,
            allowOrigins: ["http://127.0.0.1:34524/", " http://localhost:3000 ", "http://127.0.0.1:34524"],
          },
        },
      })
    );
    const loaded = config_Load(["--config", configPath], tempDir);
    assert.equal(loaded.userCorsAllowAll, true);
    assert.deepEqual(loaded.userCorsAllowOrigins, ["http://127.0.0.1:34524", "http://localhost:3000"]);

    fs.writeFileSync(
      configPath,
      JSON.stringify({ user: { cors: { allowOrigins: "http://localhost:3000" } } })
    );
    assert.throws(() => config_Load(["--config", configPath], tempDir), /Invalid user\.cors\.allowOrigins/);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
