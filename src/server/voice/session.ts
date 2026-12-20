import type { LlmGateway, StreamMeta } from "../llm/gateway.js";
import type { ChatMessage, ToolCall } from "../llm/types.js";
import type { LatencyRecorder } from "./latency.js";
import { END_CALL_TOOL, systemPrompt, type CallPersona } from "./prompt.js";

export interface SendOptions {
  interruptible?: boolean;
  preemptible?: boolean;
}

/** How a session talks back: Twilio ConversationRelay for phone calls, a browser socket for the simulator. */
export interface SessionTransport {
  sendText(token: string, last: boolean, options?: SendOptions): void;
  end(reason: string): void;
}

export interface SessionLogger {
  info(details: Record<string, unknown>, message: string): void;
  warn(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

export interface CallSessionOptions {
  gateway: LlmGateway;
  transport: SessionTransport;
  persona: CallPersona;
  greeting: string;
  channel: "phone" | "simulator";
  latency: LatencyRecorder;
  logger: SessionLogger;
  now?: () => number;
  /** Delay before ending, so a spoken goodbye is not cut off. Receives the goodbye text. */
  goodbyeDelayMs?: (text: string) => number;
}

export type SessionState = "open" | "closing" | "ended";

const MAX_REPLY_TOKENS = 200;

/** Rough speaking time for a goodbye: about 2.5 words a second, plus a short pause. */
export function estimateSpeechMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(10_000, 800 + Math.round((words / 2.5) * 1000));
}

export class CallSession {
  readonly history: ChatMessage[];
  private state: SessionState = "open";
  private currentTurn: { controller: AbortController; done: Promise<void> } | undefined;
  private readonly now: () => number;

  constructor(private readonly options: CallSessionOptions) {
    this.now = options.now ?? (() => performance.now());
    this.history = [
      { role: "system", content: systemPrompt(options.persona) },
      { role: "assistant", content: options.greeting },
    ];
  }

  get status(): SessionState {
    return this.state;
  }

  /** A final transcription of what the resident said. */
  async handlePrompt(text: string): Promise<void> {
    if (this.state !== "open") return;
    const spoken = text.trim();
    if (!spoken) return;
    await this.cancelTurn();
    this.history.push({ role: "user", content: spoken });
    const controller = new AbortController();
    const done = this.runTurn(controller.signal, this.now());
    this.currentTurn = { controller, done };
    await done;
  }

  /** The resident spoke over the agent; keep only what they actually heard. */
  async handleInterrupt(heardText: string): Promise<void> {
    await this.cancelTurn();
    const last = this.history[this.history.length - 1];
    if (last?.role === "assistant" && !last.toolCalls?.length) {
      last.content = heardText.trim();
      if (!last.content) this.history.pop();
    }
  }

  /** The transport closed (hang-up or socket drop). */
  async close(): Promise<void> {
    await this.cancelTurn();
    this.state = "ended";
  }

  private async cancelTurn(): Promise<void> {
    const turn = this.currentTurn;
    if (!turn) return;
    turn.controller.abort();
    await turn.done.catch(() => undefined);
    this.currentTurn = undefined;
  }

  private async runTurn(signal: AbortSignal, startedAt: number): Promise<void> {
    const { gateway, transport, latency, logger, channel } = this.options;
    const reply: ChatMessage = { role: "assistant", content: "" };
    this.history.push(reply);
    let meta: StreamMeta | undefined;
    let firstTokenRecorded = false;
    const toolCalls: ToolCall[] = [];

    try {
      const stream = gateway.stream(
        "conversation",
        { messages: this.history.slice(0, -1), tools: [END_CALL_TOOL], maxTokens: MAX_REPLY_TOKENS, signal },
        (value) => (meta = value),
      );
      for await (const event of stream) {
        if (signal.aborted) return;
        if (event.type === "tool_call") {
          toolCalls.push(event.call);
          continue;
        }
        if (!event.text) continue;
        if (!firstTokenRecorded && meta) {
          firstTokenRecorded = true;
          latency.record({
            at: new Date().toISOString(),
            channel,
            provider: meta.provider,
            model: meta.model,
            firstTokenMs: Math.round(this.now() - startedAt),
            fellBack: meta.fellBack,
          });
        }
        reply.content += event.text;
        transport.sendText(event.text, false);
      }
    } catch (error) {
      if (signal.aborted) return;
      logger.error({ error: String(error) }, "conversation turn failed");
      const apology = "I'm sorry, I didn't catch that. Could you say it again?";
      reply.content = apology;
      transport.sendText(apology, true);
      return;
    }
    if (signal.aborted) return;

    transport.sendText("", true);
    if (toolCalls.length) reply.toolCalls = toolCalls;
    if (!reply.content && !toolCalls.length) this.history.pop();

    const endCall = toolCalls.find((call) => call.name === END_CALL_TOOL.name);
    for (const call of toolCalls) {
      this.history.push({ role: "tool", toolCallId: call.id, content: call === endCall ? "Call ending." : "Unknown tool." });
    }
    if (endCall) this.finish(parseReason(endCall.arguments), reply.content);
  }

  private finish(reason: string, goodbye: string): void {
    if (this.state !== "open") return;
    this.state = "closing";
    const delay = (this.options.goodbyeDelayMs ?? estimateSpeechMs)(goodbye);
    this.options.logger.info({ reason, delayMs: delay }, "ending call");
    setTimeout(() => {
      if (this.state === "ended") return;
      this.state = "ended";
      this.options.transport.end(reason);
    }, delay);
  }
}

function parseReason(rawArguments: string): string {
  try {
    const parsed = JSON.parse(rawArguments || "{}") as { reason?: unknown };
    return typeof parsed.reason === "string" ? parsed.reason : "done";
  } catch {
    return "done";
  }
}
