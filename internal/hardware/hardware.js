import { logger_Info } from "../logger/logger.js";

export const HARDWARE_PRIORITY = ["npu", "gpu", "cpu"];
const HARDWARE_TOKEN_RE = /^(npu|gpu|cpu)(?::(\d+))?$/;

/**
 * Checks whether an available device list satisfies a requested device token (e.g. "gpu" or "gpu:1").
 * @param {string} requested - Normalized device token.
 * @param {Set<string>} availableSet - Lowercase available device identifiers.
 * @returns {boolean} True when available.
 */
function hardware_isAvailable(requested, availableSet) {
  if (availableSet.has(requested)) return true;
  const match = requested.match(HARDWARE_TOKEN_RE);
  if (!match) return false;
  const [, kind, index] = match;
  if (index === undefined) {
    for (const avail of availableSet) {
      if (avail === kind || avail.startsWith(`${kind}:`)) return true;
    }
    return false;
  }
  if (index === "0" && availableSet.has(kind)) return true;
  return false;
}

/**
 * Parses a hardware mode string ("auto", "all", single device, indexed device like "gpu:1",
 * or comma-separated list like "npu,gpu:1").
 * @param {string} preferred - Raw hardwareMode setting.
 * @returns {{ mode: "auto" | "all" | "explicit", requested: string[] }} Parsed mode.
 */
export function hardware_ParseMode(preferred = "all") {
  const raw = String(preferred || "auto").trim().toLowerCase();
  if (!raw || raw === "auto") {
    return { mode: "auto", requested: [...HARDWARE_PRIORITY] };
  }
  if (raw === "all") {
    return { mode: "all", requested: [...HARDWARE_PRIORITY] };
  }
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const unique = [];
  for (const part of parts) {
    if (!HARDWARE_TOKEN_RE.test(part)) {
      throw new Error(
        `Invalid hardware device "${part}". Expected "auto", "all", or comma-separated list of npu[:N], gpu[:N], cpu[:N]`
      );
    }
    if (!unique.includes(part)) unique.push(part);
  }
  if (unique.length === 0) {
    return { mode: "auto", requested: [...HARDWARE_PRIORITY] };
  }
  return { mode: "explicit", requested: unique };
}

/**
 * Resolves active hardware backends.
 * - "auto": selects the highest-priority available device (NPU -> GPU -> CPU).
 * - "all": uses all available local devices simultaneously (ordered NPU -> GPU -> CPU).
 * - explicit device(s) (e.g. "npu", "gpu:1", "npu,gpu:0"): requires every requested device
 *   to be available; throws an Error if any requested device is missing.
 * @param {string} preferred - Requested hardware mode.
 * @param {string[]} available - Available devices reported by the AI worker.
 * @returns {{ selected: string, devices: string[], fallback: boolean, candidates: string[] }}
 */
export function hardware_Select(preferred, available = ["cpu"]) {
  const normalizedAvailable = new Set(available.map((item) => String(item).trim().toLowerCase()));
  if (!hardware_isAvailable("cpu", normalizedAvailable)) {
    normalizedAvailable.add("cpu");
  }

  const { mode, requested } = hardware_ParseMode(preferred);

  if (mode === "all") {
    const ordered = [];
    for (const kind of HARDWARE_PRIORITY) {
      for (const dev of normalizedAvailable) {
        if ((dev === kind || dev.startsWith(`${kind}:`)) && !ordered.includes(dev)) {
          ordered.push(dev);
        }
      }
    }
    const selected = ordered[0] || "cpu";
    logger_Info(`Selected hardware backends (all): ${ordered.join(", ")}`);
    return { selected, devices: ordered, fallback: false, candidates: [...HARDWARE_PRIORITY] };
  }

  if (mode === "auto") {
    for (let i = 0; i < HARDWARE_PRIORITY.length; i += 1) {
      const kind = HARDWARE_PRIORITY[i];
      for (const dev of normalizedAvailable) {
        if (dev === kind || dev.startsWith(`${kind}:`)) {
          const fallback = i > 0;
          logger_Info(`Selected hardware backend (auto): ${dev}`);
          return { selected: dev, devices: [dev], fallback, candidates: [...HARDWARE_PRIORITY] };
        }
      }
    }
    return { selected: "cpu", devices: ["cpu"], fallback: true, candidates: [...HARDWARE_PRIORITY] };
  }

  const missing = requested.filter((dev) => !hardware_isAvailable(dev, normalizedAvailable));
  if (missing.length > 0) {
    throw new Error(
      `Requested hardware device(s) unavailable: ${missing.join(", ")} (available: ${[...normalizedAvailable].join(", ")})`
    );
  }

  logger_Info(`Selected hardware backends: ${requested.join(", ")}`);
  return { selected: requested[0], devices: requested, fallback: false, candidates: requested };
}

/**
 * Queries the local AI worker for available devices and resolves hardware selection.
 * Throws when an explicitly requested device is unavailable so the caller can exit.
 * @param {string} workerUrl - Base URL of the local AI worker.
 * @param {string} preferred - Requested hardware mode.
 * @returns {Promise<{ selected: string, devices: string[], fallback: boolean, available: string[], workerOnline: boolean }>}
 */
export async function hardware_ProbeWorker(workerUrl, preferred) {
  let available = ["cpu"];
  let workerOnline = false;

  try {
    const res = await fetch(`${workerUrl}/health`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      const data = await res.json();
      available = Array.isArray(data.available_devices) ? data.available_devices : ["cpu"];
      workerOnline = true;
    }
  } catch {
    workerOnline = false;
  }

  const selection = hardware_Select(preferred, available);
  return { ...selection, available, workerOnline };
}
