// mcp package implements dual-version MCP (2026-07-28 and 2024-11-05) over XiaoZhi WebSocket.

export const MCP_VERSION_MODERN = "2026-07-28";
export const MCP_VERSION_LEGACY = "2024-11-05";

/**
 * Creates a per-connection MCP client supporting discovery, tool catalog caching, and calls.
 * @param {(msg: object) => void} sendJson - Function that sends a JSON message to the device.
 * @param {string} serverName - Client identity name.
 * @param {string} serverVersion - Client identity version.
 * @returns {object} MCP client controller.
 */
export function mcp_CreateClient(sendJson, serverName = "lzvoxd", serverVersion = "0.1.0") {
  let nextId = 10000;
  let version = null;
  let tools = [];
  const pending = new Map();

  function mcp_modernMeta() {
    return {
      "io.modelcontextprotocol/protocolVersion": MCP_VERSION_MODERN,
      "io.modelcontextprotocol/clientInfo": { name: serverName, version: serverVersion },
      "io.modelcontextprotocol/clientCapabilities": {},
    };
  }

  function mcp_request(method, params, sessionId) {
    const id = nextId;
    nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP request timeout for method ${method} (id=${id})`));
      }, 5000);
      pending.set(id, { resolve, reject, timer });
      const msg = {
        type: "mcp",
        payload: {
          jsonrpc: "2.0",
          id,
          method,
          params,
        },
      };
      if (sessionId) msg.session_id = sessionId;
      sendJson(msg);
    });
  }

  async function mcp_Warmup(sessionId) {
    try {
      const discover = await mcp_request(
        "server/discover",
        { _meta: mcp_modernMeta() },
        sessionId
      );
      if (discover?.supportedVersions?.includes(MCP_VERSION_MODERN)) {
        version = MCP_VERSION_MODERN;
      } else {
        version = MCP_VERSION_LEGACY;
      }
    } catch (err) {
      if (err?.code === -32601) {
        version = MCP_VERSION_LEGACY;
        await mcp_request(
          "initialize",
          {
            protocolVersion: MCP_VERSION_LEGACY,
            capabilities: {},
            clientInfo: { name: serverName, version: serverVersion },
          },
          sessionId
        );
      } else {
        return { ready: false, version: null, tools: [] };
      }
    }

    const collected = [];
    let cursor = undefined;
    for (let page = 0; page < 10; page += 1) {
      const params =
        version === MCP_VERSION_MODERN
          ? { withUserTools: false, _meta: mcp_modernMeta(), ...(cursor ? { cursor } : {}) }
          : { ...(cursor ? { cursor } : {}) };
      const res = await mcp_request("tools/list", params, sessionId);
      if (Array.isArray(res?.tools)) {
        collected.push(...res.tools);
      }
      if (!res?.nextCursor) break;
      cursor = res.nextCursor;
    }
    tools = collected;
    return { ready: true, version, tools };
  }

  function mcp_HandleResponse(payload) {
    if (!payload || payload.id === undefined || payload.id === null) return false;
    const entry = pending.get(payload.id);
    if (!entry) return false;
    pending.delete(payload.id);
    clearTimeout(entry.timer);
    if (payload.error) {
      const err = new Error(payload.error.message || "MCP error");
      err.code = payload.error.code;
      err.data = payload.error.data;
      entry.reject(err);
      return true;
    }
    entry.resolve(payload.result);
    return true;
  }

  async function mcp_CallTool(name, args, sessionId) {
    const params =
      version === MCP_VERSION_MODERN
        ? { name, arguments: args || {}, _meta: mcp_modernMeta() }
        : { name, arguments: args || {} };
    return mcp_request("tools/call", params, sessionId);
  }

  function mcp_Close() {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(`MCP client closed (pending id=${id})`));
    }
    pending.clear();
  }

  return {
    mcp_Warmup,
    mcp_HandleResponse,
    mcp_CallTool,
    mcp_Close,
    getVersion: () => version,
    getTools: () => tools,
  };
}
