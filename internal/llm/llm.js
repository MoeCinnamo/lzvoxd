// llm package implements an OpenAI-compatible streaming chat completions client.

const LLM_SENTENCE_BREAK_RE = /[。！？!?；;\n]+|(?<=\.)\s+/;

/**
 * Splits a streaming text buffer into complete sentences for low-latency TTS synthesis.
 * @param {string} buffer - Accumulated LLM text.
 * @returns {{ sentences: string[], remainder: string }} Extracted sentences and leftover buffer.
 */
export function llm_SplitSentences(buffer) {
  const sentences = [];
  let rest = buffer;

  while (true) {
    const match = rest.match(LLM_SENTENCE_BREAK_RE);
    if (!match || match.index === undefined) break;
    const end = match.index + match[0].length;
    const sentence = rest.slice(0, end).trim();
    if (sentence) sentences.push(sentence);
    rest = rest.slice(end).trimStart();
  }

  return { sentences, remainder: rest };
}

/**
 * Streams chat completion chunks from an OpenAI-compatible /chat/completions endpoint.
 * @param {Array<{ role: string, content: string }>} messages - Conversation history.
 * @param {object} config - Runtime configuration.
 * @param {(sentence: string) => Promise<void> | void} onSentence - Callback fired per complete sentence.
 * @param {AbortSignal} [signal] - Optional abort signal for interruption.
 * @returns {Promise<string>} Complete assistant reply text.
 */
export async function llm_ChatStream(messages, config, onSentence, signal) {
  const headers = {
    "Content-Type": "application/json",
  };
  if (config.llmApiKey) {
    headers.Authorization = `Bearer ${config.llmApiKey}`;
  }

  const endpoint = `${config.llmBaseUrl}/chat/completions`;
  const combinedSignal = signal || AbortSignal.timeout(config.llmTimeoutMs);
  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.llmModel,
      messages,
      temperature: config.llmTemperature,
      stream: true,
    }),
    signal: combinedSignal,
  });

  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    throw new Error(`LLM HTTP ${res.status}: ${body.slice(0, 240)}`);
  }

  const decoder = new TextDecoder("utf8");
  let sseBuffer = "";
  let textBuffer = "";
  let fullText = "";

  for await (const chunk of res.body) {
    sseBuffer += decoder.decode(chunk, { stream: true });
    const lines = sseBuffer.split(/\r?\n/);
    sseBuffer = lines.pop() || "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;

      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch {
        continue;
      }

      const delta = parsed?.choices?.[0]?.delta?.content;
      if (typeof delta !== "string" || delta.length === 0) continue;

      fullText += delta;
      textBuffer += delta;
      const { sentences, remainder } = llm_SplitSentences(textBuffer);
      textBuffer = remainder;
      for (const sentence of sentences) {
        if (onSentence) await onSentence(sentence);
      }
    }
  }

  const trailing = textBuffer.trim();
  if (trailing && onSentence) {
    await onSentence(trailing);
  }

  return fullText.trim();
}
