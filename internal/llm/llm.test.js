import assert from "node:assert/strict";
import test from "node:test";

import { llm_SplitSentences } from "./llm.js";

test("llm_SplitSentences splits zh, en, and ja sentences cleanly", () => {
  const zh = llm_SplitSentences("你好！今天天气很好。请问有什么");
  assert.deepEqual(zh.sentences, ["你好！", "今天天气很好。"]);
  assert.equal(zh.remainder, "请问有什么");

  const en = llm_SplitSentences("Hello world. How are you? Fine");
  assert.deepEqual(en.sentences, ["Hello world.", "How are you?"]);
  assert.equal(en.remainder, "Fine");

  const ja = llm_SplitSentences("こんにちは！元気ですか？はい");
  assert.deepEqual(ja.sentences, ["こんにちは！", "元気ですか？"]);
  assert.equal(ja.remainder, "はい");
});
