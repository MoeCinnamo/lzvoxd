import fs from "node:fs";
import path from "node:path";

import { logger_Info } from "../logger/logger.js";

export const CONFIG_DEFAULT_PATH = "config.json";
export const CONFIG_DEFAULT_HOST = "0.0.0.0";
export const CONFIG_DEFAULT_PORT = 27321;
export const CONFIG_DEFAULT_USER_HOST = "0.0.0.0";
export const CONFIG_DEFAULT_USER_PORT = 27320;
export const CONFIG_DEFAULT_AI_WORKER_PORT = 27322;
export const CONFIG_DEFAULT_WAKE_WORDS = Object.freeze(["你好，小智"]);
export const CONFIG_DEFAULT_VOICE = "zh_CN-huayan-medium";
export const CONFIG_DEFAULT_TTS_MODEL_REPO = "Trelis/piper-zh-cn-huayan-medium";
export const CONFIG_SUPPORTED_LANGUAGES = ["auto", "zh", "en", "ja"];
export const CONFIG_SUPPORTED_HARDWARE = ["auto", "npu", "gpu", "cpu"];
export const CONFIG_SUPPORTED_MODEL_SOURCES = ["modelscope", "huggingface"];
export const CONFIG_SUPPORTED_LLM_API_MODES = ["chat", "responses"];

/**
 * Parses supported CLI arguments (--config, --host, --port, --hardware, --voice, --lang, --worker-url, --help).
 * @param {string[]} argv - Process arguments excluding node and script path.
 * @returns {Record<string, string>} Parsed flag values.
 */
function config_parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = "true";
    }
  }
  return flags;
}

/**
 * Parses an integer value or returns a fallback.
 * @param {unknown} raw - Raw value.
 * @param {number} fallback - Default value.
 * @returns {number} Parsed integer.
 */
function config_toInt(raw, fallback) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Parses a float value or returns a fallback.
 * @param {unknown} raw - Raw value.
 * @param {number} fallback - Default value.
 * @returns {number} Parsed number.
 */
function config_toFloat(raw, fallback) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const parsed = Number.parseFloat(String(raw));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function config_parseWakeWords(raw) {
  if (raw === undefined) return [...CONFIG_DEFAULT_WAKE_WORDS];
  const values = Array.isArray(raw) ? raw : [raw];
  if (values.length === 0 || values.some((word) => typeof word !== "string" || !word.trim())) {
    throw new Error('Invalid wakeWords. Expected a non-empty string or an array of non-empty strings');
  }
  return [...new Set(values.map((word) => word.trim()))];
}

/**
 * Parses allowed CORS origins into a deduplicated array of trimmed strings without trailing slashes.
 * @param {unknown} raw - Raw allowOrigins configuration value.
 * @returns {string[]} Normalized origin list.
 */
function config_parseCorsOrigins(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.some((origin) => typeof origin !== "string" || !origin.trim())) {
    throw new Error("Invalid user.cors.allowOrigins. Expected an array of non-empty strings");
  }
  return [...new Set(raw.map((origin) => origin.trim().replace(/\/+$/, "")))];
}

/**
 * Reads JSON configuration from disk. Returns an empty object when the default file is absent.
 * @param {string} configPath - Absolute path to config.json.
 * @param {boolean} explicit - Whether the user explicitly passed --config.
 * @returns {object} Parsed JSON object.
 */
function config_readJson(configPath, explicit) {
  if (!fs.existsSync(configPath)) {
    if (explicit) {
      throw new Error(`Configuration file not found: ${configPath}`);
    }
    return {};
  }
  const raw = fs.readFileSync(configPath, "utf8");
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Configuration file must contain a JSON object: ${configPath}`);
  }
  return parsed;
}

/**
 * Resolves the default directory for config.json.
 * For packaged standalone executables (including UPX-compressed binaries), returns
 * the directory containing the executable; for script execution via node, returns
 * the repository root or current working directory.
 * @returns {string} Base directory path.
 */
export function config_ResolveExecDir() {
  const execBase = path.basename(process.execPath).toLowerCase();
  const isNodeRuntime = execBase === "node" || execBase === "node.exe";
  if (!isNodeRuntime) {
    return path.dirname(process.execPath);
  }
  return process.cwd();
}

/**
 * Migrates legacy top-level host/port keys into the device block and rewrites config.json.
 * @param {object} jsonCfg - Parsed JSON configuration object.
 * @param {string} configPath - Absolute path to config.json.
 * @returns {object} Migrated configuration object.
 */
function config_migrateLegacyDevice(jsonCfg, configPath) {
  const hasLegacyHost = Object.hasOwn(jsonCfg, "host");
  const hasLegacyPort = Object.hasOwn(jsonCfg, "port");
  if (!hasLegacyHost && !hasLegacyPort) return jsonCfg;

  const existingDevice =
    jsonCfg.device && typeof jsonCfg.device === "object" && !Array.isArray(jsonCfg.device)
      ? jsonCfg.device
      : {};
  const device = { ...existingDevice };
  if (hasLegacyHost) {
    if (device.host === undefined) device.host = jsonCfg.host;
  }
  if (hasLegacyPort) {
    if (device.port === undefined) device.port = jsonCfg.port;
  }

  const migrated = { device };
  for (const [key, value] of Object.entries(jsonCfg)) {
    if (key === "host" || key === "port" || key === "device") continue;
    migrated[key] = value;
  }

  fs.writeFileSync(configPath, `${JSON.stringify(migrated, null, 2)}\n`, "utf8");
  logger_Info(`Migrated legacy host/port to device block in ${configPath}`);
  return migrated;
}

/**
 * Loads unified configuration from config.json in the executable directory and optional CLI overrides.
 * @param {string[]} [argv] - CLI argument list.
 * @param {string} [cwd] - Base directory override (defaults to config_ResolveExecDir()).
 * @returns {object} Normalized runtime configuration.
 */
export function config_Load(argv = [], cwd = config_ResolveExecDir()) {
  const flags = config_parseArgs(argv);
  const explicitConfig = Boolean(flags.config);
  const configPath = path.resolve(cwd, flags.config || CONFIG_DEFAULT_PATH);
  const baseDir = path.dirname(configPath);
  const rawCfg = config_readJson(configPath, explicitConfig);
  const jsonCfg = config_migrateLegacyDevice(rawCfg, configPath);

  const device = jsonCfg.device && typeof jsonCfg.device === "object" ? jsonCfg.device : {};
  const user = jsonCfg.user && typeof jsonCfg.user === "object" ? jsonCfg.user : {};
  const userCors = user.cors && typeof user.cors === "object" && !Array.isArray(user.cors) ? user.cors : {};
  const asr = jsonCfg.asr && typeof jsonCfg.asr === "object" ? jsonCfg.asr : {};
  const tts = jsonCfg.tts && typeof jsonCfg.tts === "object" ? jsonCfg.tts : {};
  const llm = jsonCfg.llm && typeof jsonCfg.llm === "object" ? jsonCfg.llm : {};
  const audio = jsonCfg.audio && typeof jsonCfg.audio === "object" ? jsonCfg.audio : {};

  const aiWorkerHost = String(jsonCfg.aiWorkerHost ?? "127.0.0.1");
  const aiWorkerPort = config_toInt(jsonCfg.aiWorkerPort, CONFIG_DEFAULT_AI_WORKER_PORT);
  const explicitWorkerUrl = String(flags["worker-url"] ?? jsonCfg.aiWorkerUrl ?? "").trim();
  const aiWorkerUrl = (explicitWorkerUrl || `http://${aiWorkerHost}:${aiWorkerPort}`).replace(/\/+$/, "");

  const config = {
    baseDir,
    configPath,
    host: String(flags.host ?? device.host ?? CONFIG_DEFAULT_HOST),
    port: config_toInt(flags.port ?? device.port, CONFIG_DEFAULT_PORT),
    userHost: String(user.host ?? CONFIG_DEFAULT_USER_HOST),
    userPort: config_toInt(user.port, CONFIG_DEFAULT_USER_PORT),
    userCorsAllowAll: userCors.allowAll === true,
    userCorsAllowOrigins: config_parseCorsOrigins(userCors.allowOrigins),
    wsPath: String(flags["ws-path"] ?? jsonCfg.wsPath ?? "/xiaozhi/v1/"),
    wsPublicUrl: String(flags["ws-url"] ?? jsonCfg.wsPublicUrl ?? ""),
    authToken: String(flags.token ?? jsonCfg.authToken ?? ""),
    protocolVersion: config_toInt(jsonCfg.protocolVersion, 1),
    wakeWords: config_parseWakeWords(jsonCfg.wakeWords),
    timezoneOffset: config_toInt(jsonCfg.timezoneOffset, 480),
    hardwareMode: String(flags.hardware ?? jsonCfg.hardwareMode ?? "auto").toLowerCase(),
    modelSource: String(jsonCfg.modelSource ?? "modelscope").trim().toLowerCase() || "modelscope",
    aiWorkerAutoStart: jsonCfg.aiWorkerAutoStart !== false,
    pythonBin: String(jsonCfg.pythonBin ?? ""),
    aiWorkerUrl,
    aiWorkerHost,
    aiWorkerPort,
    asrLanguage: String(flags.lang ?? asr.language ?? "zh").toLowerCase(),
    asrModel: String(asr.model ?? "iic/SenseVoiceSmall"),
    asrModelsDir: String(asr.modelsDir ?? "").trim(),
    ttsVoice: String(flags.voice ?? tts.voice ?? CONFIG_DEFAULT_VOICE),
    ttsLanguage: String(flags["tts-lang"] ?? tts.language ?? "zh").toLowerCase(),
    ttsSampleRate: config_toInt(tts.sampleRate, 24000),
    ttsModelPath: String(tts.modelPath ?? ""),
    ttsModelRepo: String(tts.modelRepo ?? CONFIG_DEFAULT_TTS_MODEL_REPO),
    ttsModelsDir: String(tts.modelsDir ?? "").trim(),
    piperBin: String(tts.piperBin ?? "piper"),
    llmBaseUrl: String(flags["llm-base-url"] ?? llm.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
    llmApiMode: String(llm.apiMode ?? "responses").trim().toLowerCase() || "responses",
    llmApiKey: String(flags["llm-api-key"] ?? llm.apiKey ?? ""),
    llmModel: String(flags["llm-model"] ?? llm.model ?? "gpt-4o-mini"),
    llmSystemPrompt: String(
      llm.systemPrompt ??
        "You are XiaoZhi (智声), a concise and helpful voice assistant. Reply naturally in the user's language (Chinese, English, or Japanese)."
    ),
    llmTimeoutMs: config_toInt(llm.timeoutMs, 60000),
    llmTemperature: config_toFloat(llm.temperature, 0.7),
    ffmpegPath: String(audio.ffmpegPath ?? "ffmpeg"),
    audioFrameDurationMs: config_toInt(audio.frameDurationMs, 60),
    audioInputSampleRate: config_toInt(audio.inputSampleRate, 16000),
    audioOutputSampleRate: config_toInt(audio.outputSampleRate, 24000),
    help: flags.help === "true" || argv.includes("-h"),
  };

  config_Validate(config);
  return config;
}

/**
 * Validates normalized configuration values and throws descriptive errors on invalid input.
 * @param {object} config - Configuration object returned by config_Load.
 */
export function config_Validate(config) {
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error(`Invalid device.port: ${config.port}`);
  }
  if (!Number.isInteger(config.userPort) || config.userPort < 1 || config.userPort > 65535) {
    throw new Error(`Invalid user.port: ${config.userPort}`);
  }
  if (config.userPort === config.port) {
    throw new Error(`user.port (${config.userPort}) must differ from device.port (${config.port})`);
  }
  if (typeof config.userCorsAllowAll !== "boolean") {
    throw new Error(`Invalid user.cors.allowAll: ${config.userCorsAllowAll}`);
  }
  if (
    !Array.isArray(config.userCorsAllowOrigins) ||
    config.userCorsAllowOrigins.some((origin) => typeof origin !== "string" || !origin.trim())
  ) {
    throw new Error("Invalid user.cors.allowOrigins. Expected an array of non-empty strings");
  }
  const hwMode = String(config.hardwareMode || "").trim().toLowerCase();
  if (hwMode !== "auto" && hwMode !== "all") {
    const parts = hwMode.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0 || parts.some((p) => !/^(npu|gpu|cpu)(?::\d+)?$/.test(p))) {
      throw new Error(
        `Invalid hardwareMode "${config.hardwareMode}". Expected "auto", "all", or comma-separated list of npu[:N], gpu[:N], cpu[:N]`
      );
    }
  }
  if (!CONFIG_SUPPORTED_LANGUAGES.includes(config.asrLanguage)) {
    throw new Error(
      `Invalid asr.language "${config.asrLanguage}". Expected one of: ${CONFIG_SUPPORTED_LANGUAGES.join(", ")}`
    );
  }
  if (!["zh", "en", "ja"].includes(config.ttsLanguage)) {
    throw new Error(`Invalid tts.language "${config.ttsLanguage}". Expected one of: zh, en, ja`);
  }
  if (![1, 2, 3].includes(config.protocolVersion)) {
    throw new Error(`Invalid protocolVersion "${config.protocolVersion}". Expected 1, 2, or 3`);
  }
  if (
    !Array.isArray(config.wakeWords) ||
    config.wakeWords.length === 0 ||
    config.wakeWords.some((word) => typeof word !== "string" || !word.trim())
  ) {
    throw new Error("Invalid wakeWords. Expected an array of non-empty strings");
  }
  if (!CONFIG_SUPPORTED_MODEL_SOURCES.includes(config.modelSource)) {
    throw new Error(
      `Invalid modelSource "${config.modelSource}". Expected one of: ${CONFIG_SUPPORTED_MODEL_SOURCES.join(", ")}`
    );
  }
  if (!CONFIG_SUPPORTED_LLM_API_MODES.includes(config.llmApiMode)) {
    throw new Error(
      `Invalid llm.apiMode "${config.llmApiMode}". Expected one of: ${CONFIG_SUPPORTED_LLM_API_MODES.join(", ")}`
    );
  }
}
