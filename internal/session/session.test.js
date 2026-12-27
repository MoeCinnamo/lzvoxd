import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { session_Create } from "./session.js";

test("session routes typed detect text to LLM and ignores wake words", async (t) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const sent = [];
  const ws = {
    OPEN: 1,
    readyState: 1,
    send(data) {
      sent.push(JSON.parse(data));
    },
  };
  const config = {
    audioFrameDurationMs: 60,
    audioOutputSampleRate: 24000,
    llmApiKey: "",
    llmApiMode: "chat",
    llmBaseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    llmModel: "test-model",
    llmSystemPrompt: "You are a test assistant.",
    llmTemperature: 0,
    llmTimeoutMs: 1000,
    protocolVersion: 1,
    wakeWords: ["你好，小智", "你好，小美"],
  };
  const session = session_Create(ws, config);

  await session.session_HandleMessage(
    Buffer.from(JSON.stringify({ type: "listen", state: "detect", text: "  今天天气怎么样？  " })),
    false
  );

  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].messages.at(-1), {
    role: "user",
    content: "今天天气怎么样？",
  });
  assert.equal(sent[0].text, "今天天气怎么样？");
  assert.deepEqual(
    sent.map((message) => [message.type, message.state]),
    [["stt", undefined], ["llm", undefined], ["tts", "start"], ["tts", "stop"]]
  );

  sent.length = 0;
  for (const text of ["你好，小智", "你好，小美", "唤醒", "", "   "]) {
    await session.session_HandleMessage(
      Buffer.from(JSON.stringify({ type: "listen", state: "detect", text })),
      false
    );
  }

  assert.equal(requests.length, 1);
  assert.deepEqual(sent, []);
  session.session_Close();
});
