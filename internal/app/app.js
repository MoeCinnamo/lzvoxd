import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { WebSocketServer } from "ws";

import { hardware_ProbeWorker } from "../hardware/hardware.js";
import { logger_Error, logger_Info, logger_Warn } from "../logger/logger.js";
import { ota_HandleActivate, ota_HandleRequest } from "../protocol/ota.js";
import { session_Create } from "../session/session.js";
import { user_CreateHandler } from "../user/user.js";

const APP_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Resolves pkg/ai_worker/worker.py relative to the executable/config directory first,
 * falling back to the repository root so packaged (including UPX-compressed) binaries work.
 * @param {object} config - Runtime configuration.
 * @returns {string} Path to worker.py.
 */
function app_resolveWorkerScript(config) {
  const fromBase = config.baseDir
    ? path.join(config.baseDir, "pkg", "ai_worker", "internal", "worker.py")
    : "";
  if (fromBase && fs.existsSync(fromBase)) return fromBase;
  return path.join(APP_ROOT_DIR, "pkg", "ai_worker", "internal", "worker.py");
}

/**
 * Checks whether the local AI worker HTTP health endpoint is reachable.
 * @param {string} workerUrl - Base URL of the AI worker.
 * @returns {Promise<boolean>} True if healthy.
 */
async function app_isWorkerReady(workerUrl) {
  try {
    const res = await fetch(`${workerUrl}/health`, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Stops a managed worker and waits for its process to exit.
 * @param {import("node:child_process").ChildProcess | null} workerProc - Managed worker process.
 * @returns {Promise<void>} Resolves after the process exits.
 */
async function app_stopWorker(workerProc) {
  if (!workerProc || workerProc.exitCode !== null || workerProc.signalCode !== null) return;

  await new Promise((resolve) => {
    let timer;
    const onExit = () => {
      clearTimeout(timer);
      resolve();
    };
    workerProc.once("exit", onExit);
    timer = setTimeout(() => {
      if (!workerProc.kill("SIGKILL")) onExit();
    }, 1000);
    if (!workerProc.kill("SIGTERM")) onExit();
  });
}

/**
 * Verifies local traffic reaches this server after listen succeeds.
 * @param {string} host - Configured bind host.
 * @param {number} port - Configured bind port.
 * @param {string} token - Per-startup probe token.
 * @returns {Promise<void>} Resolves when the probe response comes from this process.
 */
async function app_verifyBinding(host, port, token) {
  const probeHost = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
  const urlHost = probeHost.includes(":") && !probeHost.startsWith("[") ? `[${probeHost}]` : probeHost;
  let response;
  try {
    response = await fetch(`http://${urlHost}:${port}/_internal/startup-check`, {
      headers: {
        Connection: "close",
        "X-Lzvoxd-Startup-Token": token,
      },
      signal: AbortSignal.timeout(1000),
    });
  } catch (err) {
    throw new Error(`Port ${port} is not serving this lzvoxd instance`, { cause: err });
  }
  if (response.status !== 204 || response.headers.get("x-lzvoxd-startup-token") !== token) {
    throw new Error(`Port ${port} is not serving this lzvoxd instance`);
  }
}

/**
 * Spawns and manages pkg/ai_worker/worker.py when auto-start is enabled and no worker is running.
 * @param {object} config - Runtime configuration.
 * @returns {Promise<import("node:child_process").ChildProcess | null>} Managed child process or null.
 */
async function app_startWorker(config) {
  if (!config.aiWorkerAutoStart) return null;
  if (await app_isWorkerReady(config.aiWorkerUrl)) {
    logger_Info(`Reusing running AI worker at ${config.aiWorkerUrl}`);
    return null;
  }
  const workerScript = app_resolveWorkerScript(config);
  if (!fs.existsSync(workerScript)) {
    logger_Warn(`AI worker script not found: ${workerScript}`);
    return null;
  }

  const candidates = config.pythonBin ? [config.pythonBin] : ["python3", "python"];
  const execBase = path.basename(process.execPath).toLowerCase();
  const isStandalone = execBase !== "node" && execBase !== "node.exe";
  const workerArgs = [workerScript, "--config", config.configPath];
  if (isStandalone && config.baseDir) {
    workerArgs.push("--models-dir", path.join(config.baseDir, "models"));
  }
  let proc = null;

  for (const bin of candidates) {
    const workerUrlObj = new URL(config.aiWorkerUrl);
    const workerHost = workerUrlObj.hostname;
    const workerPort = workerUrlObj.port || (workerUrlObj.protocol === "https:" ? "443" : "80");
    const attempt = await new Promise((resolve) => {
      const child = spawn(
        bin,
        [...workerArgs, "--host", workerHost, "--port", workerPort],
        { stdio: ["ignore", "pipe", "pipe"] }
      );
      child.once("error", () => resolve(null));
      child.once("spawn", () => resolve(child));
    });
    if (attempt) {
      proc = attempt;
      logger_Info(`Started managed AI worker using "${bin}" (pid=${proc.pid}) -> ${config.aiWorkerUrl}`);
      break;
    }
  }

  if (!proc) {
    logger_Warn("Python interpreter not found; continuing without managed AI worker");
    return null;
  }

  proc.stdout.on("data", (chunk) => {
    for (const line of chunk.toString("utf8").split(/\r?\n/)) {
      if (line.trim()) process.stdout.write(`${line}\n`);
    }
  });
  proc.stderr.on("data", (chunk) => {
    for (const line of chunk.toString("utf8").split(/\r?\n/)) {
      if (line.trim()) process.stderr.write(`${line}\n`);
    }
  });
  proc.on("exit", (code, signal) => {
    if (code !== 0 && signal !== "SIGTERM" && signal !== "SIGINT") {
      logger_Warn(`Managed AI worker exited unexpectedly (code=${code}, signal=${signal})`);
    }
  });

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null || proc.signalCode !== null) break;
    if (await app_isWorkerReady(config.aiWorkerUrl)) return proc;
    await new Promise((r) => setTimeout(r, 150));
  }

  if (proc.exitCode !== null || proc.signalCode !== null) {
    throw new Error(
      `Managed AI worker exited during startup (code=${proc.exitCode}, signal=${proc.signalCode})`
    );
  }
  logger_Warn(`Managed AI worker did not report healthy within 5s at ${config.aiWorkerUrl}`);
  return proc;
}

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
 * Starts the HTTP OTA, WebSocket, and user API servers and registers graceful shutdown.
 * @param {object} config - Validated runtime configuration.
 * @returns {Promise<{ server: http.Server, userServer: http.Server, wss: WebSocketServer, close: () => Promise<void> }>}
 */
export async function app_Run(config) {
  const workerProc = await app_startWorker(config);
  const hw = await hardware_ProbeWorker(config.aiWorkerUrl, config.hardwareMode);
  const startupProbeToken = randomUUID();
  logger_Info(
    `Starting lzvoxd on http://${config.host}:${config.port} (hardware=${hw.selected}, workerOnline=${hw.workerOnline}, workerUrl=${config.aiWorkerUrl}, voice=${config.ttsVoice})`
  );

  let activeSession = null;

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;

    if (
      pathname === "/_internal/startup-check" &&
      req.method === "GET" &&
      req.headers["x-lzvoxd-startup-token"] === startupProbeToken
    ) {
      res.writeHead(204, { "X-Lzvoxd-Startup-Token": startupProbeToken });
      res.end();
      return;
    }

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

  const userHandler = user_CreateHandler(config, { startupProbeToken });
  const userServer = http.createServer((req, res) => {
    userHandler.handleRequest(req, res).catch((err) => {
      logger_Error("Error handling user API request", err);
      if (!res.headersSent) {
        const body = JSON.stringify({ code: 500, message: "Internal server error" });
        res.writeHead(500, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
        res.end(body);
      } else {
        res.end();
      }
    });
  });

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, resolve);
    });
    await app_verifyBinding(config.host, config.port, startupProbeToken);

    await new Promise((resolve, reject) => {
      userServer.once("error", reject);
      userServer.listen(config.userPort, config.userHost, resolve);
    });
    await app_verifyBinding(config.userHost, config.userPort, startupProbeToken);
  } catch (err) {
    if (userServer.listening) {
      await new Promise((resolve) => userServer.close(() => resolve()));
    }
    if (server.listening) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    if (workerProc && workerProc.exitCode === null && workerProc.signalCode === null) {
      logger_Info(`Stopping managed AI worker after startup failure (pid=${workerProc.pid})`);
      await app_stopWorker(workerProc);
    }
    throw err;
  }

  logger_Info(`HTTP OTA endpoint ready at http://${config.host}:${config.port}/xiaozhi/ota/`);
  logger_Info(`WebSocket endpoint ready at ws://${config.host}:${config.port}${wsPathNormalized}/`);
  logger_Info(`User API endpoint ready at http://${config.userHost}:${config.userPort}/api`);

  async function close() {
    if (activeSession) {
      activeSession.session_Close();
      activeSession = null;
    }
    userHandler.sessionStore.clear();
    await new Promise((resolve) => wss.close(() => resolve()));
    await new Promise((resolve) => server.close(() => resolve()));
    await new Promise((resolve) => userServer.close(() => resolve()));
    if (workerProc && workerProc.exitCode === null && workerProc.signalCode === null) {
      logger_Info(`Stopping managed AI worker (pid=${workerProc.pid})`);
      await app_stopWorker(workerProc);
    }
  }

  return { server, userServer, wss, close };
}
