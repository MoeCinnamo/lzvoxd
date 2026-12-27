import { logger_Info, logger_Warn } from "../logger/logger.js";

export const HARDWARE_PRIORITY = ["npu", "gpu", "cpu"];

/**
 * Builds the ordered fallback candidate list based on the user's preferred device.
 * Priority is always NPU (OpenVINO) -> GPU -> CPU.
 * @param {string} preferred - User preference ("auto", "npu", "gpu", or "cpu").
 * @returns {string[]} Ordered candidate devices.
 */
function hardware_buildChain(preferred) {
  const mode = String(preferred || "auto").toLowerCase();
  if (mode === "auto") return [...HARDWARE_PRIORITY];
  const rest = HARDWARE_PRIORITY.filter((dev) => dev !== mode);
  return [mode, ...rest];
}

/**
 * Resolves the active hardware backend given available devices reported by the AI worker.
 * @param {string} preferred - Requested hardware mode ("auto", "npu", "gpu", "cpu").
 * @param {string[]} available - Available devices (lowercase, e.g. ["cpu"], ["gpu", "cpu"]).
 * @returns {{ selected: string, fallback: boolean, candidates: string[] }} Selection outcome.
 */
export function hardware_Select(preferred, available = ["cpu"]) {
  const normalizedAvailable = new Set(available.map((item) => String(item).toLowerCase()));
  normalizedAvailable.add("cpu");

  const candidates = hardware_buildChain(preferred);
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (normalizedAvailable.has(candidate)) {
      const fallback = i > 0;
      if (fallback) {
        logger_Warn(
          `Requested hardware "${candidates[0]}" unavailable; falling back to "${candidate}"`
        );
      } else {
        logger_Info(`Selected hardware backend: ${candidate}`);
      }
      return { selected: candidate, fallback, candidates };
    }
  }
  return { selected: "cpu", fallback: true, candidates };
}

/**
 * Queries the local AI worker for available OpenVINO/compute devices and resolves selection.
 * @param {string} workerUrl - Base URL of the local AI worker.
 * @param {string} preferred - Requested hardware mode ("auto", "npu", "gpu", "cpu").
 * @returns {Promise<{ selected: string, fallback: boolean, available: string[], workerOnline: boolean }>}
 */
export async function hardware_ProbeWorker(workerUrl, preferred) {
  try {
    const res = await fetch(`${workerUrl}/health`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) {
      logger_Warn(`AI worker health check returned HTTP ${res.status}; defaulting to cpu`);
      return { ...hardware_Select(preferred, ["cpu"]), available: ["cpu"], workerOnline: false };
    }
    const data = await res.json();
    const available = Array.isArray(data.available_devices) ? data.available_devices : ["cpu"];
    const selection = hardware_Select(preferred, available);
    return { ...selection, available, workerOnline: true };
  } catch (err) {
    logger_Warn("AI worker unreachable during hardware probe; defaulting to cpu", err);
    return { ...hardware_Select(preferred, ["cpu"]), available: ["cpu"], workerOnline: false };
  }
}
