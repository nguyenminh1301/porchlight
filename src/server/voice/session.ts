import type { LlmGateway, StreamMeta } from "../llm/gateway.js";
import type { ChatMessage, ToolCall } from "../llm/types.js";
import type { LatencyRecorder } from "./latency.js";
import { EMERGENCY_SCRIPT, isGoodbye, SAFETY_LINE, type EmergencyGuard } from "../safety/guard.js";
import { systemPrompt, type CallBrief } from "./prompt.js";
import { endOnlyToolbox, type SessionToolbox, type ToolOutcome } from "./toolbox.js";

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
  brief: CallBrief;
  greeting: string;
  toolbox?: SessionToolbox;
  /** After this many resident turns the agent is asked to start closing. */
  chatCapTurns?: number;
  /**
   * Checks every utterance before the model; a match plays the fixed script and ends the call.
   * The model can raise the same emergency with report_emergency when the words were not on the list.
   */
  safety?: { guard: EmergencyGuard; onEmergency(phrase: string, utterance: string, source: EmergencySource): Promise<void> };
  channel: "phone" | "simulator";
  latency: LatencyRecorder;
  logger: SessionLogger;
  now?: () => number;
  /** Delay before ending, so a spoken goodbye is not cut off. Receives the goodbye text. */
  goodbyeDelayMs?: (text: string) => number;
  /** After an emergency, how long a silence lasts before Porchlight repeats what to do. */
  emergencyReminderMs?: number;
  /** After an emergency, the longest Porchlight stays on a silent line before a last safety line. */
  emergencyMaxMs?: number;
}

/** Said when the line goes quiet after an emergency, so the resident is never left with nothing. */
export const STILL_HERE_LINE =
  "I'm still here with you. If you can, please hang up and call nine one one now. The club coordinator knows and will be in touch.";

/** Added to the prompt once an emergency is open, for anything the resident says after the 911 script. */
const EMERGENCY_MODE_NOTE =
  "\n\nAn emergency is open on this call: the resident was told to hang up and call 911, and the coordinator was alerted. Stay with them. Answer in one short, calm sentence, ask whether they are hurt and can reach a phone, and keep encouraging them to call 911 themselves. Never offer to call anyone. If they say goodbye, say a short goodbye and call end_call with reason done.";

export type SessionState = "open" | "closing" | "ended";

/** "words": the phrase guard matched. "model": the model heard an emergency the guard missed. */
export type EmergencySource = "words" | "model";

// Thinking models count their thinking against this limit, so it leaves room beyond the short spoken reply.
const MAX_REPLY_TOKENS = 1024;
const MAX_TOOL_ROUNDS = 3;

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
  private readonly toolbox: SessionToolbox;
  private residentTurns = 0;
  private endReason: string | null = null;
  private alerted = false;
  private emergencyOpen = false;
  private emergencyStartedAt = 0;
  private reminder: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: CallSessionOptions) {
    this.now = options.now ?? (() => performance.now());
    this.toolbox = options.toolbox ?? endOnlyToolbox;
    this.history = [
      { role: "system", content: systemPrompt(options.brief) },
      { role: "assistant", content: options.greeting },
    ];
  }

  get status(): SessionState {
    return this.state;
  }

  /** Why the agent ended the call, or null if it did not. */
  get reason(): string | null {
    return this.endReason;
  }

  /** A final transcription of what the resident said. */
  async handlePrompt(text: string): Promise<void> {
    if (this.state !== "open") return;
    const spoken = text.trim();
    if (!spoken) return;
    this.clearReminder();
    await this.cancelTurn();
    const emergency = this.options.safety?.guard.check(spoken);
    if (emergency) {
      this.history.push({ role: "user", content: spoken });
      await this.raiseEmergency(emergency.phrase, spoken, "words");
      return;
    }
    this.residentTurns += 1;
    this.history.push({ role: "user", content: spoken });
    const cap = this.options.chatCapTurns;
    if (cap && this.residentTurns === cap && this.history[0]) {
      this.history[0].content += "\n\nThe call has run long enough: start closing now, kindly, as in step 6.";
    }
    const controller = new AbortController();
    const done = this.runTurn(controller.signal, this.now());
    this.currentTurn = { controller, done };
    await done;
    if (this.currentTurn?.done === done) this.currentTurn = undefined;
    if (this.state === "open" && isGoodbye(spoken) && !controller.signal.aborted) {
      // They said goodbye and the model answered without ending the call: close it anyway, never make them say it twice.
      this.closeAfterGoodbye();
      return;
    }
    if (this.emergencyOpen && this.state === "open") this.scheduleReminder(this.lastAgentText());
  }

  /**
   * Plays the fixed 911 script, which the model cannot change, and alerts the coordinator once.
   * Porchlight then stays on the line: it never hangs up on someone who just reported an emergency.
   * The call ends only when they say goodbye or hang up, or after a long silence with a last safety line.
   */
  private async raiseEmergency(phrase: string, utterance: string, source: EmergencySource): Promise<void> {
    const { transport, logger, safety } = this.options;
    this.history.push({ role: "assistant", content: EMERGENCY_SCRIPT });
    transport.sendText(EMERGENCY_SCRIPT, true, { interruptible: false, preemptible: true });
    logger.warn({ phrase, source }, source === "words" ? "emergency phrase heard" : "model reported an emergency");
    const first = !this.emergencyOpen;
    this.alerted = true;
    if (first) {
      this.emergencyOpen = true;
      this.emergencyStartedAt = this.now();
      if (this.history[0]) this.history[0].content += EMERGENCY_MODE_NOTE;
    }
    this.scheduleReminder(EMERGENCY_SCRIPT);
    if (!first) return;
    try {
      await safety?.onEmergency(phrase, utterance, source);
    } catch (error) {
      logger.error({ error: String(error) }, "emergency escalation failed");
    }
  }

  private closeAfterGoodbye(): void {
    const { transport, logger } = this.options;
    let goodbye = this.lastAgentText();
    if (this.alerted && !/nine one one|911/i.test(goodbye)) {
      transport.sendText(SAFETY_LINE, true, { interruptible: false });
      this.history.push({ role: "assistant", content: SAFETY_LINE });
      goodbye = SAFETY_LINE;
    }
    logger.info({}, "resident said goodbye; closing the call");
    this.finish("done", goodbye);
  }

  private lastAgentText(): string {
    return [...this.history].reverse().find((message) => message.role === "assistant" && message.content)?.content ?? "";
  }

  /** Repeats what to do if the line stays quiet after an emergency. */
  private scheduleReminder(justSaid: string): void {
    this.clearReminder();
    if (this.state !== "open") return;
    const wait = (this.options.goodbyeDelayMs ?? estimateSpeechMs)(justSaid) + (this.options.emergencyReminderMs ?? 20_000);
    this.reminder = setTimeout(() => {
      this.reminder = undefined;
      if (this.state !== "open" || this.currentTurn) return;
      const { transport, logger } = this.options;
      if (this.now() - this.emergencyStartedAt >= (this.options.emergencyMaxMs ?? 20 * 60_000)) {
        logger.warn({}, "emergency line silent for too long; ending with the safety line");
        transport.sendText(SAFETY_LINE, true, { interruptible: false });
        this.history.push({ role: "assistant", content: SAFETY_LINE });
        this.finish("emergency_silence", SAFETY_LINE);
        return;
      }
      logger.info({}, "emergency line quiet; repeating what to do");
      transport.sendText(STILL_HERE_LINE, true, { interruptible: false });
      this.history.push({ role: "assistant", content: STILL_HERE_LINE });
      this.scheduleReminder(STILL_HERE_LINE);
    }, wait);
  }

  private clearReminder(): void {
    if (this.reminder) clearTimeout(this.reminder);
    this.reminder = undefined;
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
    this.clearReminder();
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
    const { transport, logger } = this.options;
    let spokenAny = false;
    let lastSpoken = "";
    let latencyRecorded = false;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const outcome = await this.streamReply(signal, startedAt, latencyRecorded);
      if (signal.aborted) return;
      if (outcome.failed && spokenAny) {
        // Something was already said this turn, so close the turn rather than apologise over it.
        transport.sendText("", true);
        return;
      }
      if (outcome.failed) {
        const apology = "I'm sorry, I didn't catch that. Could you say it again?";
        transport.sendText(apology, true);
        this.history.push({ role: "assistant", content: apology });
        return;
      }
      latencyRecorded ||= outcome.spoke;
      if (outcome.spoke) {
        spokenAny = true;
        lastSpoken = outcome.reply.content;
      }
      if (!outcome.reply.toolCalls?.length) break;

      let endReason: string | undefined;
      let emergency: string | undefined;
      for (const call of outcome.reply.toolCalls) {
        const result: ToolOutcome = await this.toolbox.execute(call.name, call.arguments).catch((error: unknown) => {
          logger.error({ tool: call.name, error: String(error) }, "tool failed");
          return { result: "That did not work; carry on without it." };
        });
        if (result.endReason) endReason = result.endReason;
        if (result.emergency) emergency = result.emergency;
        if (result.alerted) this.alerted = true;
        this.history.push({ role: "tool", toolCallId: call.id, content: result.result });
      }
      if (emergency) {
        if (spokenAny) transport.sendText("", true);
        const said = [...this.history].reverse().find((message) => message.role === "user")?.content ?? "";
        await this.raiseEmergency(emergency, said, "model");
        return;
      }
      if (endReason) {
        if (!spokenAny) {
          // The model ended the call without a word; nobody should be hung up on in silence.
          lastSpoken = endReason === "callback" ? "Talk to you then. Take care." : "Thank you for the chat. Take care, goodbye.";
          transport.sendText(lastSpoken, false);
          this.history.push({ role: "assistant", content: lastSpoken });
        }
        if (this.alerted && !/nine one one|911/i.test(lastSpoken)) {
          // After the coordinator was alerted, nobody leaves the call without hearing what to do if it gets worse.
          const line = `${lastSpoken ? " " : ""}${SAFETY_LINE}`;
          transport.sendText(line, false);
          const goodbye = [...this.history].reverse().find((message) => message.role === "assistant" && message.content);
          if (goodbye) goodbye.content += line;
          lastSpoken += line;
        }
        transport.sendText("", true);
        this.finish(endReason, lastSpoken);
        return;
      }
    }
    if (spokenAny) transport.sendText("", true);
  }

  /** One model call: streams spoken text to the transport and collects tool calls. */
  private async streamReply(
    signal: AbortSignal,
    startedAt: number,
    latencyRecorded: boolean,
  ): Promise<{ reply: ChatMessage; spoke: boolean; failed: boolean }> {
    const { gateway, transport, latency, logger, channel } = this.options;
    const reply: ChatMessage = { role: "assistant", content: "" };
    const toolCalls: ToolCall[] = [];
    let meta: StreamMeta | undefined;
    let recorded = latencyRecorded;
    let finishReason = "";
    try {
      const stream = gateway.stream(
        "conversation",
        { messages: [...this.history], tools: this.toolbox.definitions, maxTokens: MAX_REPLY_TOKENS, signal },
        (value) => (meta = value),
      );
      for await (const event of stream) {
        if (signal.aborted) break;
        if (event.type === "tool_call") {
          toolCalls.push(event.call);
          continue;
        }
        if (event.type === "finish") {
          finishReason = event.reason;
          continue;
        }
        if (!event.text) continue;
        if (!recorded && meta) {
          recorded = true;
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
      if (!signal.aborted) {
        logger.error({ error: String(error) }, "conversation turn failed");
        return { reply, spoke: false, failed: true };
      }
    }
    if (signal.aborted) return { reply, spoke: false, failed: false };
    logger.info(
      { provider: meta?.provider, firstEventMs: meta?.firstEventMs, finishReason, chars: reply.content.length, toolCalls: toolCalls.length },
      "model replied",
    );
    if (!reply.content && !toolCalls.length) {
      // An empty reply would leave the caller waiting in silence, so it counts as a failed turn.
      logger.warn({ provider: meta?.provider, finishReason }, "model returned an empty reply");
      return { reply, spoke: false, failed: true };
    }
    if (toolCalls.length) reply.toolCalls = toolCalls;
    this.history.push(reply);
    return { reply, spoke: reply.content.length > 0, failed: false };
  }

  private finish(reason: string, goodbye: string): void {
    if (this.state !== "open") return;
    this.clearReminder();
    this.state = "closing";
    this.endReason = reason;
    const delay = (this.options.goodbyeDelayMs ?? estimateSpeechMs)(goodbye);
    this.options.logger.info({ reason, delayMs: delay }, "ending call");
    setTimeout(() => {
      if (this.state === "ended") return;
      this.state = "ended";
      this.options.transport.end(reason);
    }, delay);
  }
}
