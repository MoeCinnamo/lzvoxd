import http from "node:http";

import { WebSocketServer } from "ws";

import { hardware_ProbeWorker } from "../hardware/hardware.js";
import { logger_Error, logger_Info, logger_Warn } from "../logger/logger.js";
import { ota_HandleActivate, ota_HandleRequest } from "../protocol/ota.js";
import { session_Create } from "../session/session.js";

/**
 * Validates optional Bearer authentication token on WebSocket upgrades.
 * @param {import("node:http").IncomingMessage} req - Upgrade request.
 * @param {string} expectedToken - Configured AUTH_TOKEN.
 * @returns {boolean} True when authorized.
 */
function app_isAuthorized(req, expectedToken) {
  if (!expectedToken) return true;
  const header = String(req.headers.authorization || "");
  return header === `Bearer ${expectedToken}`;
}

/**
 * Starts the HTTP OTA and single-device WebSocket server and registers graceful shutdown.
 * @param {object} config - Validated runtime configuration.
 * @returns {Promise<{ server: http.Server, wss: WebSocketServer, close: () => Promise<void> }>}
 */
export async function app_Run(config) {
  const hw = await hardware_ProbeWorker(config.aiWorkerUrl, config.hardwareMode);
  logger_Info(
    `Starting lzvoxd on http://${config.host}:${config.port} (hardware=${hw.selected}, workerOnline=${hw.workerOnline}, voice=${config.ttsVoice})`
  );

  let activeSession = null;

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;

    if (pathname === "/health" && req.method === "GET") {
      const body = JSON.stringify({
        status: "ok",
        service: "lzvoxd",
        hardware: hw.selected,
        workerOnline: hw.workerOnline,
        voice: config.ttsVoice,
      });
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
      res.end(body);
      return;
    }

    if ((pathname === "/xiaozhi/ota" || pathname === "/xiaozhi/ota/") && (req.method === "POST" || req.method === "GET")) {
      await ota_HandleRequest(req, res, config);
      return;
    }

    if (pathname === "/xiaozhi/ota/activate" && req.method === "POST") {
      ota_HandleActivate(req, res);
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  const wss = new WebSocketServer({ noServer: true });
  const wsPathNormalized = config.wsPath.replace(/\/+$/, "") || "/xiaozhi/v1";

  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname.replace(/\/+$/, "");
    if (pathname !== wsPathNormalized) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!app_isAuthorized(req, config.authToken)) {
      logger_Warn("Rejected unauthorized WebSocket upgrade request");
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws, req) => {
    if (activeSession) {
      logger_Warn("Replacing existing single-device session with new connection");
      activeSession.session_Close();
    }

    const session = session_Create(ws, config, req.headers);
    activeSession = session;

    ws.on("message", (data, isBinary) => {
      session.session_HandleMessage(data, isBinary).catch((err) => {
        logger_Error("Error handling WebSocket message", err);
      });
    });

    ws.on("close", () => {
      session.session_Close();
      if (activeSession === session) {
        activeSession = null;
      }
    });

    ws.on("error", (err) => {
      logger_Error(`WebSocket error on session ${session.sessionId}`, err);
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, resolve);
  });

  logger_Info(`HTTP OTA endpoint ready at http://${config.host}:${config.port}/xiaozhi/ota/`);
  logger_Info(`WebSocket endpoint ready at ws://${config.host}:${config.port}${wsPathNormalized}/`);

  async function close() {
    if (activeSession) {
      activeSession.session_Close();
      activeSession = null;
    }
    await new Promise((resolve) => wss.close(() => resolve()));
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, wss, close };
}
