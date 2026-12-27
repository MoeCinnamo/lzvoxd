// logger package provides standardized English operational logging.

/**
 * Formats and writes a log line with a mandatory prefix and trailing space.
 * @param {string} prefix - Log prefix ("[INFO] ", "[WARN] ", or "[ERROR] ").
 * @param {string} message - English diagnostic message.
 * @param {unknown} [detail] - Optional structured detail or error.
 */
function logger_write(prefix, message, detail) {
  const ts = new Date().toISOString();
  const suffix = detail === undefined ? "" : ` | ${detail instanceof Error ? detail.message : String(detail)}`;
  const line = `${prefix}${ts} ${message}${suffix}\n`;
  if (prefix === "[ERROR] ") {
    process.stderr.write(line);
    return;
  }
  process.stdout.write(line);
}

/**
 * Writes an informational log message to stdout.
 * @param {string} message - Message to log.
 * @param {unknown} [detail] - Optional extra detail.
 */
export function logger_Info(message, detail) {
  logger_write("[INFO] ", message, detail);
}

/**
 * Writes a warning log message to stdout.
 * @param {string} message - Warning message to log.
 * @param {unknown} [detail] - Optional extra detail.
 */
export function logger_Warn(message, detail) {
  logger_write("[WARN] ", message, detail);
}

/**
 * Writes an error log message to stderr.
 * @param {string} message - Error message to log.
 * @param {unknown} [detail] - Optional error object or detail.
 */
export function logger_Error(message, detail) {
  logger_write("[ERROR] ", message, detail);
}
