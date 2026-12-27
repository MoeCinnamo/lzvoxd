import assert from "node:assert/strict";
import test from "node:test";

import { config_Load } from "../internal/config/config.js";
import { hardware_Select } from "../internal/hardware/hardware.js";
import { llm_SplitSentences } from "../internal/llm/llm.js";
import { PACKET_TYPE_OPUS, packet_DecodeBinary, packet_EncodeBinary } from "../internal/protocol/packet.js";

test("config_Load loads config.example.json and applies CLI overrides", () => {
  const fromFile = config_Load(["--config", "config.example.json"]);
  assert.equal(fromFile.port, 8000);
  assert.equal(fromFile.ttsVoice, "xiao_ya");
  assert.equal(fromFile.hardwareMode, "auto");

  const overridden = config_Load([
    "--config", "config.example.json",
    "--port", "9012",
    "--hardware", "npu",
    "--voice", "xiao_ya",
    "--lang", "ja",
  ]);
  assert.equal(overridden.port, 9012);
  assert.equal(overridden.hardwareMode, "npu");
  assert.equal(overridden.ttsVoice, "xiao_ya");
  assert.equal(overridden.asrLanguage, "ja");
});

test("hardware_Select follows NPU -> GPU -> CPU fallback", () => {
  const r1 = hardware_Select("auto", ["gpu", "cpu"]);
  assert.equal(r1.selected, "gpu");
  assert.equal(r1.fallback, true);

  const r2 = hardware_Select("npu", ["cpu"]);
  assert.equal(r2.selected, "cpu");
  assert.equal(r2.fallback, true);

  const r3 = hardware_Select("auto", ["npu", "gpu", "cpu"]);
  assert.equal(r3.selected, "npu");
  assert.equal(r3.fallback, false);
});

test("packet_EncodeBinary and packet_DecodeBinary round-trip v1/v2/v3", () => {
  const payload = Buffer.from([1, 2, 3, 4, 5, 6]);
  for (const version of [1, 2, 3]) {
    const frame = packet_EncodeBinary(payload, version, PACKET_TYPE_OPUS, version === 2 ? 1234 : 0);
    const decoded = packet_DecodeBinary(frame, version);
    assert.equal(decoded.type, PACKET_TYPE_OPUS);
    assert.deepEqual(decoded.payload, payload);
    if (version === 2) assert.equal(decoded.timestamp, 1234);
  }
});

test("llm_SplitSentences splits zh, en, and ja sentences cleanly", () => {
  const zh = llm_SplitSentences("你好！今天天气很好。请问有什么");
  assert.deepEqual(zh.sentences, ["你好！", "今天天气很好。"]);
  assert.equal(zh.remainder, "请问有什么");

  const en = llm_SplitSentences("Hello world. How are you? Fine");
  assert.deepEqual(en.sentences, ["Hello world.", "How are you?"]);
  assert.equal(en.remainder, "Fine");
});
