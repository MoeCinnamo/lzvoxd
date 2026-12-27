// tts package calls the local Piper TTS HTTP worker (default voice: Xiao Ya).

/**
 * Synthesizes text to WAV audio bytes via the local Piper TTS worker.
 * @param {string} text - Text to synthesize.
 * @param {object} config - Runtime configuration.
 * @param {AbortSignal} [signal] - Optional abort signal.
 * @returns {Promise<{ audio: Buffer, sampleRate: number, voice: string }>} Synthesized audio.
 */
export async function tts_Synthesize(text, config, signal) {
  const res = await fetch(`${config.aiWorkerUrl}/tts`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text,
      voice: config.ttsVoice,
      language: config.ttsLanguage,
      sample_rate: config.ttsSampleRate,
    }),
    signal: signal || AbortSignal.timeout(30000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Piper TTS worker HTTP ${res.status}: ${body.slice(0, 200)}`);
  }

  const arrayBuffer = await res.arrayBuffer();
  const sampleRateHeader = Number.parseInt(res.headers.get("x-sample-rate") || "", 10);
  return {
    audio: Buffer.from(arrayBuffer),
    sampleRate: Number.isFinite(sampleRateHeader) ? sampleRateHeader : config.ttsSampleRate,
    voice: res.headers.get("x-voice") || config.ttsVoice,
  };
}
