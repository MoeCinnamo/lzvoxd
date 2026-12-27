import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import { logger_Info, logger_Warn } from "../logger/logger.js";

const USER_SOURCE_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const USER_SESSION_COOKIE_NAME = "Authentication";
export const USER_SESSION_TTL_SECONDS = 24 * 60 * 60;
export const USER_SESSION_REMEMBER_TTL_SECONDS = 7 * 24 * 60 * 60;
export const USER_ADMIN_ID = 0;
export const USER_ADMIN_GROUP_ID = 0;
export const USER_USERS_FILENAME = "users.json";
export const USER_GROUPS_FILENAME = "groups.json";
export const USER_AGENTS_FILENAME = "agents.json";
export const USER_USERS_RELATIVE_PATH = path.join("data", USER_USERS_FILENAME);
export const USER_GROUPS_RELATIVE_PATH = path.join("data", USER_GROUPS_FILENAME);
export const USER_AGENTS_RELATIVE_PATH = path.join("data", USER_AGENTS_FILENAME);

const USER_MAX_BODY_BYTES = 16 * 1024;
const USER_ARGON2_MEMORY_KIB = 65536;
const USER_ARGON2_PASSES = 3;
const USER_ARGON2_PARALLELISM = 1;
const USER_ARGON2_TAG_LENGTH = 32;
const USER_ARGON2_SALT_BYTES = 16;

/**
 * Wraps Node.js built-in async Argon2id derivation.
 * [musl-compat] Uses Node.js built-in node:crypto argon2 instead of native C++ addons
 * so builds stay portable on Alpine Linux / musl libc and single-executable targets.
 * @param {string} message - Client-side pre-hashed password string.
 * @param {Buffer} nonce - Random salt buffer.
 * @param {{ memory: number, passes: number, parallelism: number, tagLength: number }} params - Argon2id cost parameters.
 * @returns {Promise<Buffer>} Derived key bytes.
 */
function user_argon2id(message, nonce, params) {
  return new Promise((resolve, reject) => {
    crypto.argon2(
      "argon2id",
      {
        message,
        nonce,
        memory: params.memory,
        passes: params.passes,
        parallelism: params.parallelism,
        tagLength: params.tagLength,
      },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      }
    );
  });
}

/**
 * Parses an Argon2id PHC string ($argon2id$v=19$m=...,t=...,p=...$<salt>$<hash>).
 * @param {string} phc - Stored PHC hash string.
 * @returns {{ memory: number, passes: number, parallelism: number, salt: Buffer, hash: Buffer } | null} Parsed fields or null.
 */
function user_parsePhcHash(phc) {
  if (typeof phc !== "string") return null;
  const parts = phc.split("$");
  if (parts.length !== 6 || parts[0] !== "" || parts[1] !== "argon2id" || parts[2] !== "v=19") {
    return null;
  }
  const paramMap = {};
  for (const segment of parts[3].split(",")) {
    const [k, v] = segment.split("=");
    if (!k || !v || !/^\d+$/.test(v)) return null;
    paramMap[k] = Number.parseInt(v, 10);
  }
  const memory = paramMap.m;
  const passes = paramMap.t;
  const parallelism = paramMap.p;
  if (!memory || !passes || !parallelism) return null;

  const salt = Buffer.from(parts[4], "base64");
  const hash = Buffer.from(parts[5], "base64");
  if (salt.length < 8 || hash.length < 16) return null;

  return { memory, passes, parallelism, salt, hash };
}

/**
 * Hashes a client-side password hash using Argon2id and returns a standard PHC string.
 * @param {string} clientHash - Pre-hashed password submitted by the frontend.
 * @returns {Promise<string>} Argon2id PHC hash string suitable for data/users.json.
 */
export async function user_HashPassword(clientHash) {
  if (typeof clientHash !== "string" || clientHash.length === 0) {
    throw new Error("Password hash must be a non-empty string");
  }
  const salt = crypto.randomBytes(USER_ARGON2_SALT_BYTES);
  const derived = await user_argon2id(clientHash, salt, {
    memory: USER_ARGON2_MEMORY_KIB,
    passes: USER_ARGON2_PASSES,
    parallelism: USER_ARGON2_PARALLELISM,
    tagLength: USER_ARGON2_TAG_LENGTH,
  });
  const saltB64 = salt.toString("base64").replace(/=+$/, "");
  const hashB64 = derived.toString("base64").replace(/=+$/, "");
  return `$argon2id$v=19$m=${USER_ARGON2_MEMORY_KIB},t=${USER_ARGON2_PASSES},p=${USER_ARGON2_PARALLELISM}$${saltB64}$${hashB64}`;
}

/**
 * Verifies a client-side password hash against a stored Argon2id PHC string.
 * @param {string} clientHash - Pre-hashed password submitted by the frontend.
 * @param {string} storedPhcHash - Stored Argon2id PHC hash from data/users.json.
 * @returns {Promise<boolean>} True when the hash matches.
 */
export async function user_VerifyPassword(clientHash, storedPhcHash) {
  if (typeof clientHash !== "string" || clientHash.length === 0) return false;
  const parsed = user_parsePhcHash(storedPhcHash);
  if (!parsed) return false;
  const derived = await user_argon2id(clientHash, parsed.salt, {
    memory: parsed.memory,
    passes: parsed.passes,
    parallelism: parsed.parallelism,
    tagLength: parsed.hash.length,
  });
  if (derived.length !== parsed.hash.length) return false;
  return crypto.timingSafeEqual(derived, parsed.hash);
}

/**
 * Creates an in-memory session store. Sessions do not persist across server restarts.
 * @returns {{ create: Function, get: Function, delete: Function, clear: Function, size: Function }}
 */
export function user_CreateSessionStore() {
  const sessions = new Map();

  function user_pruneExpired(now = Date.now()) {
    for (const [id, entry] of sessions.entries()) {
      if (entry.expiresAt <= now) {
        sessions.delete(id);
      }
    }
  }

  return {
    create(username, remember = false, userId = null) {
      const now = Date.now();
      user_pruneExpired(now);
      const ttlSeconds = remember ? USER_SESSION_REMEMBER_TTL_SECONDS : USER_SESSION_TTL_SECONDS;
      const sessionId = crypto.randomBytes(32).toString("hex");
      const entry = {
        sessionId,
        username,
        userId: Number.isInteger(userId) ? userId : null,
        createdAt: now,
        expiresAt: now + ttlSeconds * 1000,
        ttlSeconds,
      };
      sessions.set(sessionId, entry);
      return entry;
    },
    get(sessionId) {
      if (!sessionId || typeof sessionId !== "string") return null;
      const entry = sessions.get(sessionId);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now()) {
        sessions.delete(sessionId);
        return null;
      }
      return entry;
    },
    delete(sessionId) {
      return sessions.delete(sessionId);
    },
    clear() {
      sessions.clear();
    },
    size() {
      user_pruneExpired();
      return sessions.size;
    },
  };
}

/**
 * Parses an HTTP Cookie header into a key-value map.
 * @param {string | undefined} cookieHeader - Raw Cookie header string.
 * @returns {Record<string, string>} Parsed cookies.
 */
export function user_ParseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return cookies;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      cookies[key] = rawValue;
    }
  }
  return cookies;
}

/**
 * Verifies the incoming request's Authentication cookie against the in-memory session store.
 * @param {import("node:http").IncomingMessage} req - HTTP request.
 * @param {ReturnType<typeof user_CreateSessionStore>} sessionStore - Active session store.
 * @returns {{ sessionId: string, username: string, createdAt: number, expiresAt: number, ttlSeconds: number } | null}
 */
export function user_VerifyRequestSession(req, sessionStore) {
  const cookies = user_ParseCookies(req.headers.cookie);
  const token = cookies[USER_SESSION_COOKIE_NAME];
  if (!token) return null;
  return sessionStore.get(token);
}

/**
 * Resolves the data directory.
 * When running as a compiled standalone executable, uses <execDir>/data;
 * when running from source via node, uses <sourceRoot>/data.
 * @param {object} [config] - Optional runtime config (supports explicit dataDir override).
 * @returns {string} Absolute path to the data directory.
 */
export function user_ResolveDataDir(config = {}) {
  if (config.dataDir) return path.resolve(config.dataDir);
  const execBase = path.basename(process.execPath).toLowerCase();
  const isNodeRuntime = execBase === "node" || execBase === "node.exe";
  if (!isNodeRuntime) {
    return path.join(path.dirname(process.execPath), "data");
  }
  return path.join(USER_SOURCE_ROOT_DIR, "data");
}

/**
 * Computes the client-side pre-hash (SHA-256 lowercase hex) for a plaintext password.
 * Matches the frontend pre-hashing step before backend Argon2id hashing.
 * @param {string} plainPassword - Plaintext password.
 * @returns {string} Lowercase SHA-256 hex digest.
 */
export function user_ClientHashPassword(plainPassword) {
  if (typeof plainPassword !== "string" || plainPassword.length === 0) {
    throw new Error("Password must be a non-empty string");
  }
  return crypto.createHash("sha256").update(plainPassword, "utf8").digest("hex");
}

/**
 * Retrieves the current full git commit hash, or "unknown" when unavailable.
 * @param {string} [cwd] - Working directory for git lookup.
 * @returns {string} Full git hash or "unknown".
 */
export function user_GetGitHash(cwd = USER_SOURCE_ROOT_DIR) {
  try {
    const hash = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return hash || "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Normalizes a user's groups field into an array of numeric group IDs.
 * @param {unknown} rawGroups - Raw groups field from users.json.
 * @returns {number[]} Normalized group IDs.
 */
function user_normalizeGroups(rawGroups) {
  if (typeof rawGroups === "number" && Number.isInteger(rawGroups)) return [rawGroups];
  if (Array.isArray(rawGroups)) {
    return rawGroups.filter((id) => typeof id === "number" && Number.isInteger(id));
  }
  return [];
}

/**
 * Loads user records from data/users.json.
 * Expected format: [{ "id": 0, "username": "...", "passwordHash": "$argon2id$...", "groups": [0] }]
 * @param {string} usersFilePath - Absolute path to users.json.
 * @returns {Array<{ id?: number, username: string, passwordHash: string, groups: number[] }>} Valid user entries.
 */
function user_loadUsers(usersFilePath) {
  if (!fs.existsSync(usersFilePath)) {
    logger_Warn(`Users file not found: ${usersFilePath}`);
    return [];
  }
  try {
    const raw = fs.readFileSync(usersFilePath, "utf8");
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    return list
      .filter(
        (entry) =>
          entry &&
          typeof entry.username === "string" &&
          entry.username.length > 0 &&
          typeof entry.passwordHash === "string" &&
          entry.passwordHash.length > 0
      )
      .map((entry) => ({
        ...(Number.isInteger(entry.id) ? { id: entry.id } : {}),
        username: entry.username,
        passwordHash: entry.passwordHash,
        groups: user_normalizeGroups(entry.groups),
      }));
  } catch (err) {
    logger_Warn(`Failed to read users file: ${usersFilePath}`, err);
    return [];
  }
}

/**
 * Loads group records from data/groups.json.
 * Expected format: [{ "id": 0, "name": "admin" }]
 * @param {string} groupsFilePath - Absolute path to groups.json.
 * @returns {Array<{ id: number, name: string }>} Valid group entries.
 */
export function user_LoadGroups(groupsFilePath) {
  if (!fs.existsSync(groupsFilePath)) return [];
  try {
    const raw = fs.readFileSync(groupsFilePath, "utf8");
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    return list.filter(
      (entry) => entry && Number.isInteger(entry.id) && typeof entry.name === "string" && entry.name.length > 0
    );
  } catch (err) {
    logger_Warn(`Failed to read groups file: ${groupsFilePath}`, err);
    return [];
  }
}

/**
 * Loads agent records from data/agents.json.
 * Expected format: [{ "id": 0, "name": "...", "userId": 0 }]
 * @param {string} agentsFilePath - Absolute path to agents.json.
 * @returns {Array<{ id: number, name: string, userId: number }>} Valid agent entries.
 */
export function user_LoadAgents(agentsFilePath) {
  if (!fs.existsSync(agentsFilePath)) return [];
  try {
    const raw = fs.readFileSync(agentsFilePath, "utf8");
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    return list.filter(
      (entry) =>
        entry &&
        Number.isInteger(entry.id) &&
        typeof entry.name === "string" &&
        entry.name.length > 0 &&
        Number.isInteger(entry.userId)
    );
  } catch (err) {
    logger_Warn(`Failed to read agents file: ${agentsFilePath}`, err);
    return [];
  }
}

/**
 * Persists agent records to data/agents.json as a top-level JSON array.
 * @param {string} agentsFilePath - Absolute path to agents.json.
 * @param {Array<{ id: number, name: string, userId: number }>} agents - Agent records.
 */
function user_saveAgents(agentsFilePath, agents) {
  fs.mkdirSync(path.dirname(agentsFilePath), { recursive: true });
  fs.writeFileSync(agentsFilePath, `${JSON.stringify(agents, null, 2)}\n`, "utf8");
}

/**
 * Returns true when first-run administrative setup is required
 * (data/users.json is missing or contains no user with id === 0).
 * @param {string} [dataDir] - Data directory path.
 * @returns {boolean} True when admin setup must run.
 */
export function user_NeedsSetup(dataDir = user_ResolveDataDir()) {
  const usersFilePath = path.join(dataDir, USER_USERS_FILENAME);
  if (!fs.existsSync(usersFilePath)) return true;
  const users = user_loadUsers(usersFilePath);
  return !users.some((entry) => entry.id === USER_ADMIN_ID);
}

/**
 * Runs interactive first-run setup to create the admin group (id=0) and admin user (id=0).
 * @param {{ dataDir?: string, input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, gitHash?: string }} [options]
 * @returns {Promise<{ username: string, dataDir: string, usersFilePath: string, groupsFilePath: string }>}
 */
export async function user_SetupAdminInteractive(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : user_ResolveDataDir();
  const input = options.input || process.stdin;
  const output = options.output || process.stdout;
  const gitHash = options.gitHash || user_GetGitHash();
  const isTty = Boolean(input.isTTY && output.isTTY);

  output.write(`lzvoxd version dev ${gitHash}\n\n`);
  output.write("To get started, you need to set up administrative users\n");

  const rl = readline.createInterface({
    input,
    output,
    terminal: isTty,
  });

  let maskPassword = false;
  let currentPrompt = "";
  if (isTty && typeof rl._writeToOutput === "function") {
    const origWrite = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (str) => {
      if (!maskPassword) {
        origWrite(str);
        return;
      }
      if (str === "\r\n" || str === "\n" || str === "\r") return;
      origWrite(`\r\x1b[2K${currentPrompt}${"*".repeat(rl.line.length)}`);
    };
  }

  const lineQueue = [];
  let waiter = null;
  let closed = false;

  const onLine = (line) => {
    const trimmed = String(line || "").trim();
    if (waiter) {
      const current = waiter;
      waiter = null;
      current.resolve(trimmed);
    } else {
      lineQueue.push(trimmed);
    }
  };
  const onClose = () => {
    closed = true;
    if (waiter) {
      const current = waiter;
      waiter = null;
      current.reject(new Error("Input closed before setup completed"));
    }
  };
  rl.on("line", onLine);
  rl.once("close", onClose);

  async function user_ask(promptText, hidden = false) {
    currentPrompt = promptText;
    if (isTty) {
      maskPassword = false;
      rl.setPrompt(promptText);
      rl.prompt(true);
      if (hidden) maskPassword = true;
    } else {
      output.write(promptText);
    }

    let answer;
    if (lineQueue.length > 0) {
      answer = lineQueue.shift();
    } else if (closed) {
      throw new Error("Input closed before setup completed");
    } else {
      answer = await new Promise((resolve, reject) => {
        waiter = { resolve, reject };
      });
    }

    if (hidden && isTty) {
      maskPassword = false;
      output.write("\n");
    }
    return answer;
  }

  let username = "";
  let password = "";
  try {
    while (!username) {
      username = await user_ask("username> ", false);
      if (!username && !isTty) {
        throw new Error("Admin username cannot be empty");
      }
    }

    while (!password) {
      password = await user_ask("password> ", true);
      if (!password && !isTty) {
        throw new Error("Admin password cannot be empty");
      }
    }
  } finally {
    maskPassword = false;
    rl.removeListener("line", onLine);
    rl.removeListener("close", onClose);
    rl.close();
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const groupsFilePath = path.join(dataDir, USER_GROUPS_FILENAME);
  const usersFilePath = path.join(dataDir, USER_USERS_FILENAME);

  const existingGroups = user_LoadGroups(groupsFilePath);
  const groups = existingGroups.some((g) => g.id === USER_ADMIN_GROUP_ID)
    ? existingGroups
    : [{ id: USER_ADMIN_GROUP_ID, name: "administrators" }, ...existingGroups];
  fs.writeFileSync(groupsFilePath, `${JSON.stringify(groups, null, 2)}\n`, "utf8");

  const existingUsers = fs.existsSync(usersFilePath) ? user_loadUsers(usersFilePath) : [];
  const clientHash = user_ClientHashPassword(password);
  const passwordHash = await user_HashPassword(clientHash);
  const adminUser = {
    id: USER_ADMIN_ID,
    username,
    passwordHash,
    groups: [USER_ADMIN_GROUP_ID],
  };
  const users = [adminUser, ...existingUsers.filter((u) => u.id !== USER_ADMIN_ID)];
  fs.writeFileSync(usersFilePath, `${JSON.stringify(users, null, 2)}\n`, "utf8");

  logger_Info(`Initialized administrator user "${username}" (id=0) in ${usersFilePath}`);
  return { username, dataDir, usersFilePath, groupsFilePath };
}

/**
 * Computes CORS response headers for a request by echoing the request Origin when allowed.
 * Never emits wildcard '*' so credentialed requests ('credentials: "include"') work safely.
 * @param {import("node:http").IncomingMessage} req - HTTP request.
 * @param {boolean} allowAll - Whether any Origin should be echoed.
 * @param {Set<string>} allowOriginSet - Normalized allowed origins when allowAll is false.
 * @returns {Record<string, string>} CORS headers to include in the response.
 */
function user_getCorsHeaders(req, allowAll, allowOriginSet) {
  const rawOrigin = req.headers.origin;
  if (typeof rawOrigin !== "string" || !rawOrigin.trim()) return {};
  const origin = rawOrigin.trim();
  const normalized = origin.replace(/\/+$/, "");
  if (!allowAll && !allowOriginSet.has(normalized)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

/**
 * Determines whether a request originates from a different host than the target server.
 * Ports are ignored because cookies are scoped by host/site rather than port.
 * @param {import("node:http").IncomingMessage} req - HTTP request.
 * @returns {boolean} True when Origin hostname differs from Host hostname.
 */
function user_isCrossSiteOrigin(req) {
  const rawOrigin = req.headers.origin;
  if (typeof rawOrigin !== "string" || !rawOrigin.trim()) return false;
  try {
    const originHost = new URL(rawOrigin.trim()).hostname.toLowerCase();
    const requestHost = new URL(`http://${req.headers.host || "localhost"}`).hostname.toLowerCase();
    return Boolean(originHost && requestHost && originHost !== requestHost);
  } catch {
    return false;
  }
}

/**
 * Writes a JSON HTTP response.
 * @param {import("node:http").ServerResponse} res - HTTP response.
 * @param {number} statusCode - HTTP status code.
 * @param {object} payload - Response JSON object.
 * @param {Record<string, string>} [extraHeaders] - Additional headers.
 */
function user_sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * Reads and parses a JSON request body with a hard size limit.
 * @param {import("node:http").IncomingMessage} req - HTTP request.
 * @param {number} [maxBytes] - Maximum allowed body bytes.
 * @returns {Promise<object>} Parsed JSON object.
 */
function user_readJsonBody(req, maxBytes = USER_MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        const parsed = text ? JSON.parse(text) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new Error("JSON body must be an object"));
          return;
        }
        resolve(parsed);
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

/**
 * Creates the HTTP request handler for the user backend API server.
 * Serves:
 * - GET /api -> {"code":200,"message":"OK"}
 * - POST /api/login -> verifies frontend passwordHash via Argon2id against data/users.json
 *   and sets an Authentication cookie backed by an in-memory session (24h default, 7d if remember=true).
 * @param {object} config - Runtime configuration.
 * @param {{ sessionStore?: ReturnType<typeof user_CreateSessionStore>, usersFilePath?: string, startupProbeToken?: string }} [options]
 * @returns {{ handleRequest: Function, sessionStore: ReturnType<typeof user_CreateSessionStore> }}
 */
export function user_CreateHandler(config, options = {}) {
  const sessionStore = options.sessionStore || user_CreateSessionStore();
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : user_ResolveDataDir(config);
  const usersFilePath = options.usersFilePath || path.join(dataDir, USER_USERS_FILENAME);
  const agentsFilePath = options.agentsFilePath || path.join(dataDir, USER_AGENTS_FILENAME);
  const startupProbeToken = options.startupProbeToken || "";
  const corsAllowAll = config?.userCorsAllowAll === true;
  const corsAllowOrigins = new Set(
    Array.isArray(config?.userCorsAllowOrigins)
      ? config.userCorsAllowOrigins
          .filter((origin) => typeof origin === "string" && origin.trim().length > 0)
          .map((origin) => origin.trim().replace(/\/+$/, ""))
      : []
  );

  async function handleRequest(req, res) {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const rawPathname = reqUrl.pathname;
    const pathname = rawPathname.replace(/\/+$/, "") || "/";

    if (
      startupProbeToken &&
      pathname === "/_internal/startup-check" &&
      req.method === "GET" &&
      req.headers["x-lzvoxd-startup-token"] === startupProbeToken
    ) {
      res.writeHead(204, { "X-Lzvoxd-Startup-Token": startupProbeToken });
      res.end();
      return;
    }

    const corsHeaders = user_getCorsHeaders(req, corsAllowAll, corsAllowOrigins);
    const sendJson = (statusCode, payload, extraHeaders = {}) =>
      user_sendJson(res, statusCode, payload, { ...corsHeaders, ...extraHeaders });

    if (req.method === "OPTIONS") {
      if (Object.keys(corsHeaders).length > 0) {
        const requestHeaders = req.headers["access-control-request-headers"];
        res.writeHead(204, {
          ...corsHeaders,
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers":
            typeof requestHeaders === "string" && requestHeaders.trim()
              ? requestHeaders
              : "Content-Type",
          "Access-Control-Max-Age": "600",
        });
      } else {
        res.writeHead(204);
      }
      res.end();
      return;
    }

    if (pathname === "/api") {
      if (req.method !== "GET") {
        sendJson(405, { code: 405, message: "Method not allowed" });
        return;
      }
      sendJson(200, { code: 200, message: "OK" });
      return;
    }

    if (pathname === "/api/login") {
      if (req.method !== "POST") {
        sendJson(405, { code: 405, message: "Method not allowed" });
        return;
      }

      let body;
      try {
        body = await user_readJsonBody(req);
      } catch (err) {
        logger_Warn("Rejected invalid /api/login request body", err);
        sendJson(400, { code: 400, message: "Invalid request body" });
        return;
      }

      const username = typeof body.username === "string" ? body.username.trim() : "";
      const passwordHash = typeof body.passwordHash === "string" ? body.passwordHash : "";
      const remember = body.remember === true;

      if (!username || !passwordHash) {
        sendJson(400, { code: 400, message: "username and passwordHash are required" });
        return;
      }

      const users = user_loadUsers(usersFilePath);
      const userRecord = users.find((entry) => entry.username === username);
      if (!userRecord) {
        logger_Warn(`Failed login attempt for unknown user: ${username}`);
        sendJson(401, { code: 401, message: "Invalid username or password" });
        return;
      }

      let matched = false;
      try {
        matched = await user_VerifyPassword(passwordHash, userRecord.passwordHash);
      } catch (err) {
        logger_Warn(`Password verification error for user: ${username}`, err);
      }

      if (!matched) {
        logger_Warn(`Failed login attempt for user: ${username}`);
        sendJson(401, { code: 401, message: "Invalid username or password" });
        return;
      }

      const session = sessionStore.create(
        username,
        remember,
        Number.isInteger(userRecord.id) ? userRecord.id : null
      );
      const sameSiteAttrs = user_isCrossSiteOrigin(req) ? "SameSite=None; Secure" : "SameSite=Lax";
      const cookie = `${USER_SESSION_COOKIE_NAME}=${session.sessionId}; HttpOnly; ${sameSiteAttrs}; Path=/; Max-Age=${session.ttlSeconds}`;
      logger_Info(`User logged in: ${username} (remember=${remember}, ttl=${session.ttlSeconds}s)`);
      sendJson(
        200,
        {
          code: 200,
          message: "OK",
          ...(Number.isInteger(userRecord.id) ? { id: userRecord.id } : {}),
          username,
          groups: userRecord.groups,
          expiresAt: new Date(session.expiresAt).toISOString(),
        },
        { "Set-Cookie": cookie }
      );
      return;
    }

    if (pathname === "/api/agents/list") {
      if (req.method !== "GET") {
        sendJson(405, { code: 405, message: "Method not allowed" });
        return;
      }
      const session = user_VerifyRequestSession(req, sessionStore);
      if (!session || !Number.isInteger(session.userId)) {
        sendJson(401, { code: 401, message: "Unauthorized" });
        return;
      }
      const agents = user_LoadAgents(agentsFilePath).filter((a) => a.userId === session.userId);
      sendJson(200, { code: 200, agents, message: "OK" });
      return;
    }

    if (pathname === "/api/agents/add") {
      if (req.method !== "POST") {
        sendJson(405, { code: 405, message: "Method not allowed" });
        return;
      }
      const session = user_VerifyRequestSession(req, sessionStore);
      if (!session || !Number.isInteger(session.userId)) {
        sendJson(401, { code: 401, message: "Unauthorized" });
        return;
      }
      let body;
      try {
        body = await user_readJsonBody(req);
      } catch (err) {
        logger_Warn("Rejected invalid /api/agents/add request body", err);
        sendJson(400, { code: 400, message: "Invalid request body" });
        return;
      }
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        sendJson(400, { code: 400, message: "name is required" });
        return;
      }
      const agents = user_LoadAgents(agentsFilePath);
      const nextId = agents.reduce((max, a) => (a.id > max ? a.id : max), -1) + 1;
      agents.push({ id: nextId, name, userId: session.userId });
      user_saveAgents(agentsFilePath, agents);
      logger_Info(`Agent added: id=${nextId}, name=${name}, userId=${session.userId}`);
      sendJson(201, { code: 201, message: "OK" });
      return;
    }

    if (pathname === "/api/agents/delete") {
      if (req.method !== "DELETE") {
        sendJson(405, { code: 405, message: "Method not allowed" });
        return;
      }
      const session = user_VerifyRequestSession(req, sessionStore);
      if (!session || !Number.isInteger(session.userId)) {
        sendJson(401, { code: 401, message: "Unauthorized" });
        return;
      }
      let rawId = reqUrl.searchParams.get("id");
      if (rawId === null) {
        try {
          const body = await user_readJsonBody(req);
          if (body.id !== undefined) rawId = String(body.id);
        } catch (err) {
          logger_Warn("Rejected invalid /api/agents/delete request body", err);
          sendJson(400, { code: 400, message: "Invalid request body" });
          return;
        }
      }
      if (rawId === null || !/^\d+$/.test(rawId)) {
        sendJson(400, { code: 400, message: "Valid id is required" });
        return;
      }
      const targetId = Number.parseInt(rawId, 10);
      const agents = user_LoadAgents(agentsFilePath);
      const idx = agents.findIndex((a) => a.id === targetId && a.userId === session.userId);
      if (idx === -1) {
        sendJson(404, { code: 404, message: "Agent not found" });
        return;
      }
      const [removed] = agents.splice(idx, 1);
      user_saveAgents(agentsFilePath, agents);
      logger_Info(`Agent deleted: id=${removed.id}, name=${removed.name}, userId=${session.userId}`);
      sendJson(200, { code: 200, message: "OK" });
      return;
    }

    sendJson(404, { code: 404, message: "Not found" });
  }

  return { handleRequest, sessionStore };
}
