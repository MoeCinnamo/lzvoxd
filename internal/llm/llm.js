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
 * Resolves the target OpenAI-compatible endpoint URL and mode ('chat' or 'responses').
 * @param {string} baseUrl - Configured LLM base URL.
 * @param {string} [apiMode] - Configured mode ('responses' by default, or 'chat').
 * @returns {{ endpoint: string, mode: "chat" | "responses" }} Resolved endpoint and mode.
 */
function llm_resolveEndpoint(baseUrl, apiMode = "responses") {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(cleanBase)) {
    return { endpoint: cleanBase, mode: "chat" };
  }
  if (/\/responses$/i.test(cleanBase)) {
    return { endpoint: cleanBase, mode: "responses" };
  }
  const mode = String(apiMode || "responses").trim().toLowerCase() === "chat" ? "chat" : "responses";
  return {
    endpoint: mode === "chat" ? `${cleanBase}/chat/completions` : `${cleanBase}/responses`,
    mode,
  };
}

/**
 * Builds the request body for either OpenAI Chat Completions or Responses API.
 * @param {Array<{ role: string, content: string }>} messages - Conversation history.
 * @param {object} config - Runtime configuration.
 * @param {"chat" | "responses"} mode - Target API mode.
 * @returns {object} JSON-serializable request payload.
 */
function llm_buildRequestBody(messages, config, mode) {
  if (mode === "chat") {
    return {
      model: config.llmModel,
      messages,
      temperature: config.llmTemperature,
      stream: true,
    };
  }
  const instructions = [];
  const input = [];
  for (const msg of messages) {
    if (msg?.role === "system" && typeof msg.content === "string") {
      instructions.push(msg.content);
    } else if (msg) {
      input.push({ role: msg.role, content: msg.content });
    }
  }
  const body = {
    model: config.llmModel,
    input,
    temperature: config.llmTemperature,
    stream: true,
  };
  if (instructions.length > 0) {
    body.instructions = instructions.join("\n\n");
  }
  return body;
}

/**
 * Extracts streamed text delta from either Chat Completions or Responses SSE JSON payload.
 * @param {object} parsed - Parsed SSE JSON payload.
 * @param {"chat" | "responses"} mode - Target API mode.
 * @returns {string} Extracted text delta or empty string.
 */
function llm_extractDelta(parsed, mode) {
  if (mode === "responses") {
    if (parsed?.type === "response.output_text.delta" && typeof parsed.delta === "string") {
      return parsed.delta;
    }
    return "";
  }
  const delta = parsed?.choices?.[0]?.delta?.content;
  return typeof delta === "string" ? delta : "";
}

/**
 * Streams reply chunks from an OpenAI-compatible /responses or /chat/completions endpoint.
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

  const { endpoint, mode } = llm_resolveEndpoint(config.llmBaseUrl, config.llmApiMode);
  const combinedSignal = signal || AbortSignal.timeout(config.llmTimeoutMs);
  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(llm_buildRequestBody(messages, config, mode)),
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

      const delta = llm_extractDelta(parsed, mode);
      if (!delta) continue;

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
