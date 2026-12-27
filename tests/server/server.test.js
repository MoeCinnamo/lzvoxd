import assert from "node:assert/strict";
import test from "node:test";

import WebSocket from "ws";

import { app_Run } from "../../internal/app/app.js";
import { config_Load } from "../../internal/config/config.js";

test("black-box: app_Run serves OTA, health, activate, and negotiates WS audio frame duration", async () => {
  const port = 18000 + Math.floor(Math.random() * 1000);
  const workerPort = 19000 + Math.floor(Math.random() * 900);
  const config = config_Load([
    "--host", "127.0.0.1",
    "--port", String(port),
    "--worker-url", `http://127.0.0.1:${workerPort}`,
  ]);
  const app = await app_Run(config);

  try {
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.service, "lzvoxd");

    const otaRes = await fetch(`http://127.0.0.1:${port}/xiaozhi/ota/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Device-Id": "02:00:00:00:00:01",
        "Client-Id": "11111111-2222-4333-8444-555555555555",
      },
      body: JSON.stringify({ application: { version: "2.5.4" } }),
    });
    assert.equal(otaRes.status, 200);
    const otaJson = await otaRes.json();
    assert.equal(otaJson.mqtt, undefined);
    assert.ok(otaJson.websocket.url.includes("/xiaozhi/v1/"));

    const activateRes = await fetch(`http://127.0.0.1:${port}/xiaozhi/ota/activate`, {
      method: "POST",
    });
    assert.equal(activateRes.status, 200);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/xiaozhi/v1/`, {
      headers: {
        "Device-Id": "02:00:00:00:00:01",
        "Protocol-Version": "1",
      },
    });

    await new Promise((resolve, reject) => {
      let timer;
      const cleanup = () => {
        clearTimeout(timer);
        ws.off("open", onOpen);
        ws.off("error", onError);
      };
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onError = (err) => {
        cleanup();
        reject(err);
      };
      timer = setTimeout(() => {
        cleanup();
        reject(new Error("Timed out waiting for WebSocket open"));
      }, 4000);
      ws.once("open", onOpen);
      ws.once("error", onError);
    });

    for (const [requestedFrameDuration, expectedFrameDuration] of [[20, 20], [60, 60], [999, 60]]) {
      const helloReplyPromise = new Promise((resolve, reject) => {
        let timer;
        const cleanup = () => {
          clearTimeout(timer);
          ws.off("message", onMessage);
          ws.off("error", onError);
        };
        const onMessage = (data) => {
          cleanup();
          resolve(JSON.parse(data.toString("utf8")));
        };
        const onError = (err) => {
          cleanup();
          reject(err);
        };
        timer = setTimeout(() => {
          cleanup();
          reject(new Error("Timed out waiting for hello reply"));
        }, 4000);
        ws.once("message", onMessage);
        ws.once("error", onError);
      });
      ws.send(JSON.stringify({
        type: "hello",
        version: 1,
        transport: "websocket",
        audio_params: {
          format: "opus",
          sample_rate: 16000,
          channels: 1,
          frame_duration: requestedFrameDuration,
        },
      }));
      const helloReply = await helloReplyPromise;

      assert.equal(helloReply.type, "hello");
      assert.equal(helloReply.transport, "websocket");
      assert.ok(helloReply.session_id);
      assert.equal(helloReply.audio_params.frame_duration, expectedFrameDuration);
    }

    ws.close();
  } finally {
    await app.close();
  }
});
