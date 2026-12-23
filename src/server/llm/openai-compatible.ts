import { hedgedFetch } from "./hedged-fetch.js";
import { readSseData } from "./sse.js";
import type { ChatMessage, ChatRequest, LlmProvider, StreamEvent, ToolCall } from "./types.js";

export interface OpenAiCompatibleOptions {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Provider-specific fields merged into every request body. */
  extraBody?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  /** Send the request a second time when it has not been answered after this long; the first answer wins. */
  hedgeAfterMs?: number;
  /** Wait before the second request when the first one failed. */
  retryDelayMs?: number;
  /** Gets one line per request with its timings, so slow turns can be traced in the logs. */
  log?: (details: Record<string, unknown>, message: string) => void;
}

interface StreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
        extra_content?: Record<string, unknown>;
      }>;
    };
    finish_reason?: string | null;
  }>;
}

function toWireMessage(message: ChatMessage): Record<string, unknown> {
  if (message.role === "tool") {
    return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  }
  if (message.role === "assistant" && message.toolCalls?.length) {
    return {
      role: "assistant",
      content: message.content || null,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments },
        ...(call.extra ? { extra_content: call.extra } : {}),
      })),
    };
  }
  return { role: message.role, content: message.content };
}

/** Streams chat completions from any OpenAI-compatible endpoint (Gemini and DeepSeek both offer one). */
export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name: string;
  readonly model: string;
  private readonly options: OpenAiCompatibleOptions;
  /** Set once the provider refuses our reasoning setting, so later requests leave it to the model's default. */
  private dropReasoning = false;

  constructor(options: OpenAiCompatibleOptions) {
    this.options = options;
    this.name = options.name;
    this.model = options.model;
  }

  async *streamChat(request: ChatRequest): AsyncIterable<StreamEvent> {
    const { baseUrl, apiKey, model, extraBody, fetchImpl = fetch, log, hedgeAfterMs = 2000, retryDelayMs = 500 } = this.options;
    const sentAt = performance.now();
    const since = () => Math.round(performance.now() - sentAt);
    const body: Record<string, unknown> = {
      model,
      stream: true,
      messages: request.messages.map(toWireMessage),
      ...extraBody,
    };
    if (this.dropReasoning) delete body.reasoning_effort;
    if (request.maxTokens) body.max_tokens = request.maxTokens;
    if (request.responseFormat === "json") body.response_format = { type: "json_object" };
    if (request.tools?.length) {
      body.tools = request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
    }

    const post = () =>
      hedgedFetch(
        async (signal) =>
          fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
            body: JSON.stringify(body),
            signal,
          }),
        { hedgeAfterMs, retryDelayMs, signal: request.signal },
      );
    let response = await post();
    let headersMs = since();
    let detail = "";
    if (response.status === 400 && "reasoning_effort" in body) {
      detail = await response.text().catch(() => "");
      // Each model accepts its own set of thinking levels; if ours is refused, use the model's default.
      if (/thinking|reasoning/i.test(detail)) {
        this.dropReasoning = true;
        delete body.reasoning_effort;
        response = await post();
        headersMs = since();
        detail = "";
      }
    }
    if (!response.ok || !response.body) {
      if (!detail) detail = await response.text().catch(() => "");
      log?.({ provider: this.name, model, status: response.status, headersMs }, "LLM request failed");
      throw new Error(`${this.name} returned HTTP ${response.status}: ${detail.slice(0, 300)}`);
    }

    const calls: ToolCall[] = [];
    const openCall = new Map<number, ToolCall>();
    let finishReason = "";
    let firstChunkMs: number | undefined;
    let chars = 0;
    for await (const data of readSseData(response.body)) {
      firstChunkMs ??= since();
      if (data === "[DONE]") break;
      const chunk = JSON.parse(data) as StreamChunk;
      const choice = chunk.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const delta = choice?.delta;
      if (delta?.content) {
        chars += delta.content.length;
        yield { type: "text", text: delta.content };
      }
      for (const part of delta?.tool_calls ?? []) {
        // Gemini sends parallel calls whole, all with index 0; a second name on an index is a new call, not a fragment.
        let call = openCall.get(part.index);
        if (!call || (part.function?.name && call.name)) {
          call = { id: "", name: "", arguments: "" };
          openCall.set(part.index, call);
          calls.push(call);
        }
        if (part.id) call.id = part.id;
        if (part.function?.name) call.name = part.function.name;
        if (part.function?.arguments) call.arguments += part.function.arguments;
        if (part.extra_content) call.extra = { ...call.extra, ...part.extra_content };
      }
    }
    for (const [position, call] of calls.entries()) {
      yield { type: "tool_call", call: { ...call, id: call.id || `call_${position}` } };
    }
    log?.(
      { provider: this.name, model, status: response.status, headersMs, firstChunkMs, totalMs: since(), finishReason, chars, toolCalls: calls.length },
      "LLM request done",
    );
    yield { type: "finish", reason: finishReason || "unknown" };
  }
}
