import crypto from "node:crypto";

import { asr_Transcribe } from "../asr/asr.js";
import { audio_DecodeOpusFramesToWav, audio_EncodeOpusFrames } from "../audio/audio.js";
import { llm_ChatStream } from "../llm/llm.js";
import { logger_Error, logger_Info, logger_Warn } from "../logger/logger.js";
import { mcp_CreateClient } from "../protocol/mcp.js";
import { PACKET_TYPE_OPUS, packet_DecodeBinary, packet_EncodeBinary } from "../protocol/packet.js";
import { tts_Synthesize } from "../tts/tts.js";

/**
 * Creates a single-device XiaoZhi conversation session over WebSocket.
 * @param {import("ws").WebSocket} ws - Connected WebSocket instance.
 * @param {object} config - Runtime configuration.
 * @param {object} headers - Upgrade request headers.
 * @returns {object} Session controller.
 */
export function session_Create(ws, config, headers = {}) {
  const sessionId = crypto.randomUUID();
  const deviceId = String(headers["device-id"] || "unknown-device");
  let protocolVersion = Number.parseInt(String(headers["protocol-version"] || config.protocolVersion), 10);
  if (![1, 2, 3].includes(protocolVersion)) protocolVersion = config.protocolVersion;

  let listening = false;
  let speaking = false;
  let activeAbort = null;
  let audioFrameDurationMs = config.audioFrameDurationMs;
  let audioFrames = [];
  const history = [{ role: "system", content: config.llmSystemPrompt }];

  function session_sendJson(msg) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  function session_sendBinary(opusFrame, timestamp = 0) {
    if (ws.readyState === ws.OPEN) {
      ws.send(packet_EncodeBinary(opusFrame, protocolVersion, PACKET_TYPE_OPUS, timestamp));
    }
  }

  const mcpClient = mcp_CreateClient(session_sendJson, "lzvoxd", "0.1.0");

  function session_cancelActiveTurn() {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    if (speaking) {
      speaking = false;
      session_sendJson({ session_id: sessionId, type: "tts", state: "stop" });
    }
  }

  function session_sleep(ms, abortSignal) {
    if (ms <= 0 || abortSignal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (abortSignal) abortSignal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      if (abortSignal) abortSignal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function session_speakSentence(text, abortSignal) {
    if (abortSignal.aborted) return;
    session_sendJson({
      session_id: sessionId,
      type: "tts",
      state: "sentence_start",
      text,
    });
    const { audio, sampleRate } = await tts_Synthesize(text, config, abortSignal);
    if (abortSignal.aborted) return;
    const frames = await audio_EncodeOpusFrames(audio, {
      ffmpegPath: config.ffmpegPath,
      sampleRate,
      frameDurationMs: audioFrameDurationMs,
      inputFormat: "wav",
    });

    const frameMs = audioFrameDurationMs || 60;
    const prebufferFrames = 3;
    let timestamp = 0;
    let sent = 0;
    let nextSendAt = Date.now();

    for (let i = 0; i < frames.length; i += 1) {
      if (abortSignal.aborted) return;
      if (i >= prebufferFrames) {
        const delay = nextSendAt - Date.now();
        if (delay > 0) await session_sleep(delay, abortSignal);
        if (abortSignal.aborted) return;
      }
      session_sendBinary(frames[i], timestamp);
      timestamp += frameMs;
      sent += 1;
      if (i >= prebufferFrames - 1) {
        nextSendAt = Math.max(nextSendAt, Date.now()) + frameMs;
      }
    }

    if (sent > 0 && !abortSignal.aborted) {
      await session_sleep(frameMs, abortSignal);
      logger_Info(`TTS sent ${sent} frames (${sampleRate}Hz, ${frameMs}ms/frame) for session ${sessionId}`);
    }
  }

  async function session_processUtterance(textInput = null) {
    const isTextInput = typeof textInput === "string";
    let captured = [];
    let userText = "";
    if (isTextInput) {
      userText = textInput.trim();
      if (!userText) return;
      listening = false;
      audioFrames = [];
    } else {
      captured = audioFrames;
      audioFrames = [];
      if (captured.length === 0) return;
    }

    session_cancelActiveTurn();
    const controller = new AbortController();
    activeAbort = controller;

    try {
      if (!isTextInput) {
        const wav = await audio_DecodeOpusFramesToWav(captured, {
          ffmpegPath: config.ffmpegPath,
          inputSampleRate: config.audioInputSampleRate,
          frameDurationMs: audioFrameDurationMs,
        });
        const asrResult = await asr_Transcribe(wav, config, controller.signal);
        if (controller.signal.aborted || !asrResult.text) {
          logger_Info(`Empty ASR result for session ${sessionId}`);
          return;
        }
        logger_Info(`ASR [${asrResult.language}/${asrResult.device}]: ${asrResult.text}`);
        userText = asrResult.text;
      }

      if (controller.signal.aborted) return;
      session_sendJson({ session_id: sessionId, type: "stt", text: userText });
      history.push({ role: "user", content: userText });

      speaking = true;
      session_sendJson({ session_id: sessionId, type: "llm", emotion: "happy", text: "🙂" });
      session_sendJson({ session_id: sessionId, type: "tts", state: "start" });

      const reply = await llm_ChatStream(
        history,
        config,
        (sentence) => session_speakSentence(sentence, controller.signal),
        controller.signal
      );

      if (reply) {
        history.push({ role: "assistant", content: reply });
      }
      if (!controller.signal.aborted) {
        speaking = false;
        session_sendJson({ session_id: sessionId, type: "tts", state: "stop" });
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        logger_Error(`Voice turn failed for session ${sessionId}`, err);
        session_sendJson({
          session_id: sessionId,
          type: "alert",
          status: "Error",
          message: err.message || "Backend processing error",
          emotion: "sad",
        });
      }
      speaking = false;
      session_sendJson({ session_id: sessionId, type: "tts", state: "stop" });
    } finally {
      if (activeAbort === controller) {
        activeAbort = null;
      }
    }
  }

  async function session_handleJson(msg) {
    if (!msg || typeof msg.type !== "string") {
      logger_Warn(`Ignored malformed JSON message for session ${sessionId}`);
      return;
    }

    switch (msg.type) {
      case "hello": {
        if (Number.isInteger(msg.version) && [1, 2, 3].includes(msg.version)) {
          protocolVersion = msg.version;
        }
        const requestedFrameDurationMs = Number(msg.audio_params?.frame_duration);
        audioFrameDurationMs = [20, 60].includes(requestedFrameDurationMs)
          ? requestedFrameDurationMs
          : config.audioFrameDurationMs;
        session_sendJson({
          type: "hello",
          transport: "websocket",
          session_id: sessionId,
          audio_params: {
            format: "opus",
            sample_rate: config.audioOutputSampleRate,
            channels: 1,
            frame_duration: audioFrameDurationMs,
          },
        });
        logger_Info(`Session hello acknowledged: ${sessionId} (device=${deviceId}, v${protocolVersion})`);
        if (msg.features?.mcp) {
          mcpClient.mcp_Warmup(sessionId).then((res) => {
            if (res.ready) {
              logger_Info(`MCP warmup ready (${res.version}, ${res.tools.length} tools)`);
            }
          }).catch((err) => {
            logger_Warn("MCP warmup failed", err);
          });
        }
        break;
      }
      case "listen": {
        if (msg.state === "start") {
          session_cancelActiveTurn();
          listening = true;
          audioFrames = [];
          logger_Info(`Listening started (${msg.mode || "auto"}) for session ${sessionId}`);
        } else if (msg.state === "stop") {
          listening = false;
          logger_Info(`Listening stopped (${audioFrames.length} frames) for session ${sessionId}`);
          await session_processUtterance();
        } else if (msg.state === "detect") {
          const text = typeof msg.text === "string" ? msg.text.trim() : "";
          if (!text) break;
          if (text === "唤醒" || config.wakeWords.includes(text)) {
            logger_Info(`Wake word detected: ${text} (session=${sessionId})`);
          } else {
            await session_processUtterance(text);
          }
        }
        break;
      }
      case "abort": {
        logger_Info(`Session aborted: ${msg.reason || "unspecified"} (session=${sessionId})`);
        listening = false;
        audioFrames = [];
        session_cancelActiveTurn();
        break;
      }
      case "mcp": {
        mcpClient.mcp_HandleResponse(msg.payload);
        break;
      }
      case "iot": {
        logger_Info(`Received legacy "iot" message for session ${sessionId} (MCP is preferred)`);
        break;
      }
      default:
        logger_Info(`Unhandled message type "${msg.type}" for session ${sessionId}`);
    }
  }

  function session_HandleAudio(rawData) {
    if (!listening) return;
    try {
      const decoded = packet_DecodeBinary(rawData, protocolVersion);
      if (decoded.type === PACKET_TYPE_OPUS && decoded.payload.length > 0) {
        audioFrames.push(decoded.payload);
      }
    } catch (err) {
      logger_Warn("Failed to decode incoming binary audio frame", err);
    }
  }

  async function session_HandleMessage(data, isBinary) {
    if (isBinary) {
      session_HandleAudio(data);
      return;
    }
    try {
      const msg = JSON.parse(data.toString("utf8"));
      await session_handleJson(msg);
    } catch (err) {
      logger_Warn("Failed to parse incoming WebSocket JSON message", err);
    }
  }

  function session_Close() {
    listening = false;
    audioFrames = [];
    session_cancelActiveTurn();
    mcpClient.mcp_Close();
    logger_Info(`Session closed: ${sessionId}`);
  }

  return {
    sessionId,
    session_HandleMessage,
    session_HandleAudio,
    session_Close,
  };
}
