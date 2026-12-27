// logger package provides standardized English operational logging.

/**
 * Formats the current local time as "yyyy-MM-dd HH:mm:ss".
 * @returns {string} Formatted timestamp string.
 */
function logger_formatTimestamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

/**
 * Formats and writes a log line with a timestamp and mandatory prefix.
 * @param {string} prefix - Log prefix ("[DEBUG] ", "[INFO] ", "[WARN] ", or "[ERROR] ").
 * @param {string} message - English diagnostic message.
 * @param {unknown} [detail] - Optional structured detail or error.
 */
function logger_write(prefix, message, detail) {
  const ts = logger_formatTimestamp();
  const suffix = detail === undefined ? "" : ` | ${detail instanceof Error ? detail.message : String(detail)}`;
  const line = `${ts} ${prefix}${message}${suffix}\n`;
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
 * Writes a debug log message to stdout.
 * @param {string} message - Diagnostic message.
 * @param {unknown} [detail] - Optional extra detail.
 */
export function logger_Debug(message, detail) {
  logger_write("[DEBUG] ", message, detail);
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
