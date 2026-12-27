// asr package calls the local FunASR HTTP worker to transcribe speech (zh / en / ja).

/**
 * Sends WAV audio bytes to the local FunASR worker and returns recognized text.
 * @param {Buffer} wavBuffer - 16 kHz mono WAV audio bytes.
 * @param {object} config - Runtime configuration.
 * @param {AbortSignal} [signal] - Optional abort signal.
 * @returns {Promise<{ text: string, language: string, device: string }>} Transcription result.
 */
export async function asr_Transcribe(wavBuffer, config, signal) {
  const res = await fetch(`${config.aiWorkerUrl}/asr`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      audio_b64: wavBuffer.toString("base64"),
      language: config.asrLanguage,
      model: config.asrModel,
      hardware_mode: config.hardwareMode,
    }),
    signal: signal || AbortSignal.timeout(30000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`FunASR worker HTTP ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = await res.json();
  return {
    text: String(data.text || "").trim(),
    language: String(data.language || config.asrLanguage),
    device: String(data.device || "cpu"),
  };
}
