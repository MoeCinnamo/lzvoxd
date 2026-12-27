import { logger_Info } from "../logger/logger.js";

export const HARDWARE_PRIORITY = ["npu", "gpu", "cpu"];

/**
 * Parses a hardware mode string ("auto", "all", single device, or comma-separated list like "npu,gpu").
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
    if (!HARDWARE_PRIORITY.includes(part)) {
      throw new Error(
        `Invalid hardware device "${part}". Expected "auto", "all", or a comma-separated list of: ${HARDWARE_PRIORITY.join(", ")}`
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
 * - explicit device(s) (e.g. "npu" or "npu,gpu"): requires every requested device to be
 *   available; throws an Error if any requested device is missing.
 * @param {string} preferred - Requested hardware mode.
 * @param {string[]} available - Available devices reported by the AI worker.
 * @returns {{ selected: string, devices: string[], fallback: boolean, candidates: string[] }}
 */
export function hardware_Select(preferred, available = ["cpu"]) {
  const normalizedAvailable = new Set(available.map((item) => String(item).toLowerCase()));
  normalizedAvailable.add("cpu");

  const { mode, requested } = hardware_ParseMode(preferred);

  if (mode === "all") {
    const devices = HARDWARE_PRIORITY.filter((dev) => normalizedAvailable.has(dev));
    const selected = devices[0] || "cpu";
    logger_Info(`Selected hardware backends (all): ${devices.join(", ")}`);
    return { selected, devices, fallback: false, candidates: [...HARDWARE_PRIORITY] };
  }

  if (mode === "auto") {
    for (let i = 0; i < HARDWARE_PRIORITY.length; i += 1) {
      const candidate = HARDWARE_PRIORITY[i];
      if (normalizedAvailable.has(candidate)) {
        const fallback = i > 0;
        logger_Info(`Selected hardware backend (auto): ${candidate}`);
        return { selected: candidate, devices: [candidate], fallback, candidates: [...HARDWARE_PRIORITY] };
      }
    }
    return { selected: "cpu", devices: ["cpu"], fallback: true, candidates: [...HARDWARE_PRIORITY] };
  }

  const missing = requested.filter((dev) => !normalizedAvailable.has(dev));
  if (missing.length > 0) {
    throw new Error(
      `Requested hardware device(s) unavailable: ${missing.join(", ")} (available: ${[...normalizedAvailable].join(", ")})`
    );
  }

  const devices = requested;
  logger_Info(`Selected hardware backends: ${devices.join(", ")}`);
  return { selected: devices[0], devices, fallback: false, candidates: devices };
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
