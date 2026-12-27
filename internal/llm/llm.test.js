import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { llm_ChatStream, llm_SplitSentences } from "./llm.js";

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

test("llm_ChatStream supports OpenAI responses and chat endpoints", async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      seen.push({ url: req.url, body });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (req.url === "/v1/responses") {
        res.write('event: response.output_text.delta\n');
        res.write('data: {"type":"response.output_text.delta","delta":"你好！"}\n\n');
        res.write('data: {"type":"response.output_text.delta","delta":"我是智声。"}\n\n');
        res.write("data: [DONE]\n\n");
      } else {
        res.write('data: {"choices":[{"delta":{"content":"收到。"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"没问题！"}}]}\n\n');
        res.write("data: [DONE]\n\n");
      }
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const messages = [
    { role: "system", content: "You are concise." },
    { role: "user", content: "hi" },
  ];

  try {
    const respSentences = [];
    const respText = await llm_ChatStream(
      messages,
      { llmBaseUrl: baseUrl, llmApiMode: "responses", llmModel: "test-model", llmTemperature: 0.5, llmTimeoutMs: 5000 },
      (s) => respSentences.push(s)
    );
    assert.equal(respText, "你好！我是智声。");
    assert.deepEqual(respSentences, ["你好！", "我是智声。"]);
    assert.equal(seen[0].url, "/v1/responses");
    assert.equal(seen[0].body.instructions, "You are concise.");
    assert.deepEqual(seen[0].body.input, [{ role: "user", content: "hi" }]);

    const chatSentences = [];
    const chatText = await llm_ChatStream(
      messages,
      { llmBaseUrl: baseUrl, llmApiMode: "chat", llmModel: "test-model", llmTemperature: 0.5, llmTimeoutMs: 5000 },
      (s) => chatSentences.push(s)
    );
    assert.equal(chatText, "收到。没问题！");
    assert.deepEqual(chatSentences, ["收到。", "没问题！"]);
    assert.equal(seen[1].url, "/v1/chat/completions");
    assert.deepEqual(seen[1].body.messages, messages);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
