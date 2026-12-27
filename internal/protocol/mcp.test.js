import assert from "node:assert/strict";
import test from "node:test";

import { MCP_VERSION_LEGACY, MCP_VERSION_MODERN, mcp_CreateClient } from "./mcp.js";

test("mcp_CreateClient completes modern 2026-07-28 discovery and tools/list", async () => {
  let client;
  const sent = [];
  client = mcp_CreateClient((msg) => {
    sent.push(msg);
    const { id, method } = msg.payload;
    if (method === "server/discover") {
      client.mcp_HandleResponse({
        jsonrpc: "2.0",
        id,
        result: { supportedVersions: [MCP_VERSION_MODERN, MCP_VERSION_LEGACY] },
      });
    } else if (method === "tools/list") {
      client.mcp_HandleResponse({
        jsonrpc: "2.0",
        id,
        result: { tools: [{ name: "self.audio_speaker.set_volume" }] },
      });
    }
  });

  const res = await client.mcp_Warmup("sess-1");
  assert.equal(res.ready, true);
  assert.equal(res.version, MCP_VERSION_MODERN);
  assert.equal(res.tools.length, 1);
  client.mcp_Close();
});

test("mcp_CreateClient falls back to legacy 2024-11-05 on -32601", async () => {
  let client;
  client = mcp_CreateClient((msg) => {
    const { id, method } = msg.payload;
    if (method === "server/discover") {
      client.mcp_HandleResponse({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: "Method not found" },
      });
    } else if (method === "initialize") {
      client.mcp_HandleResponse({
        jsonrpc: "2.0",
        id,
        result: { protocolVersion: MCP_VERSION_LEGACY },
      });
    } else if (method === "tools/list") {
      client.mcp_HandleResponse({
        jsonrpc: "2.0",
        id,
        result: { tools: [] },
      });
    }
  });

  const res = await client.mcp_Warmup("sess-2");
  assert.equal(res.ready, true);
  assert.equal(res.version, MCP_VERSION_LEGACY);
  client.mcp_Close();
});
