// ota package implements XiaoZhi HTTP OTA query and activation endpoints.

/**
 * Resolves the advertised WebSocket URL for the connecting device.
 * @param {import("node:http").IncomingMessage} req - Incoming HTTP request.
 * @param {object} config - Server configuration.
 * @returns {string} WebSocket URL.
 */
function ota_resolveWsUrl(req, config) {
  if (config.wsPublicUrl) return config.wsPublicUrl;
  const hostHeader = req.headers.host || `127.0.0.1:${config.port}`;
  const wsPath = config.wsPath.startsWith("/") ? config.wsPath : `/${config.wsPath}`;
  return `ws://${hostHeader}${wsPath}`;
}

/**
 * Sends a JSON HTTP response with explicit status code.
 * @param {import("node:http").ServerResponse} res - HTTP response object.
 * @param {number} statusCode - HTTP status code.
 * @param {object} body - JSON payload.
 */
function ota_sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

/**
 * Reads an HTTP request body safely with a size cap.
 * @param {import("node:http").IncomingMessage} req - HTTP request.
 * @returns {Promise<string>} Raw UTF-8 body.
 */
function ota_readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new Error("OTA request body exceeded 1 MiB limit"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Handles GET/POST /xiaozhi/ota/ configuration queries.
 * Omits `mqtt` so devices select WebSocket per xiaozhi-esp32 OTA specification.
 * @param {import("node:http").IncomingMessage} req - HTTP request.
 * @param {import("node:http").ServerResponse} res - HTTP response.
 * @param {object} config - Server configuration.
 */
export async function ota_HandleRequest(req, res, config) {
  if (req.method === "GET") {
    ota_sendJson(res, 200, { status: "ok", service: "lzvoxd" });
    return;
  }

  let runningVersion = "1.0.0";
  try {
    const raw = await ota_readBody(req);
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      if (parsed?.application?.version) {
        runningVersion = String(parsed.application.version);
      }
    }
  } catch {
    ota_sendJson(res, 400, { error: "Invalid JSON body" });
    return;
  }

  const wsUrl = ota_resolveWsUrl(req, config);
  ota_sendJson(res, 200, {
    websocket: {
      url: wsUrl,
      token: config.authToken || "",
      version: config.protocolVersion,
    },
    server_time: {
      timestamp: Date.now(),
      timezone_offset: config.timezoneOffset,
    },
    firmware: {
      version: runningVersion,
      url: "",
    },
  });
}

/**
 * Handles POST /xiaozhi/ota/activate. Single-device local mode auto-activates immediately.
 * @param {import("node:http").IncomingMessage} _req - HTTP request.
 * @param {import("node:http").ServerResponse} res - HTTP response.
 */
export function ota_HandleActivate(_req, res) {
  ota_sendJson(res, 200, {
    message: "Device activated",
    device_id: 1,
  });
}
