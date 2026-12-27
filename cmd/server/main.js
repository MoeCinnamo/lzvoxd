#!/usr/bin/env node
import { app_Run } from "../../internal/app/app.js";
import { config_Load } from "../../internal/config/config.js";
import { logger_Error, logger_Info } from "../../internal/logger/logger.js";
import {
  user_NeedsSetup,
  user_ResolveDataDir,
  user_SetupAdminInteractive,
} from "../../internal/user/user.js";

/**
 * Prints localized CLI usage text to stdout.
 */
function main_printHelp() {
  process.stdout.write(
    [
      "lzvoxd (智声) - XiaoZhi-compatible single-device voice server",
      "",
      "Usage:",
      "  node cmd/server/main.js [options]",
      "",
      "Options:",
      "  --host <addr>         Bind host (default: 0.0.0.0)",
      "  --port <port>         Bind port (default: 27321)",
      "  --hardware <mode>     auto | npu | gpu | cpu (default: auto)",
      "  --voice <name>        Piper TTS voice (default: xiao_ya)",
      "  --lang <lang>         ASR language: auto | zh | en | ja",
      "  --worker-url <url>    Local AI worker URL (default: http://127.0.0.1:27322)",
      "  --config <path>       JSON config file (default: config.json)",
      "  --help, -h            Show this help message",
      "",
    ].join("\n")
  );
}

/**
 * CLI entrypoint that loads configuration and invokes app_Run.
 */
async function main_Run() {
  const config = config_Load(process.argv.slice(2));
  if (config.help) {
    main_printHelp();
    return;
  }

  const dataDir = user_ResolveDataDir(config);
  if (user_NeedsSetup(dataDir)) {
    await user_SetupAdminInteractive({ dataDir });
  }

  const app = await app_Run(config);
  const shutdown = async (signal) => {
    logger_Info(`Received ${signal}, shutting down lzvoxd`);
    await app.close();
    process.exit(0);
  };

  process.once("SIGINT", () => {
    shutdown("SIGINT").catch((err) => {
      logger_Error("Shutdown failed", err);
      process.exit(1);
    });
  });
  process.once("SIGTERM", () => {
    shutdown("SIGTERM").catch((err) => {
      logger_Error("Shutdown failed", err);
      process.exit(1);
    });
  });
}

main_Run().catch((err) => {
  logger_Error("Fatal startup error", err);
  process.exit(1);
});
