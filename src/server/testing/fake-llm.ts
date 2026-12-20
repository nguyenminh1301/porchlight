import type { ChatRequest, LlmProvider, StreamEvent } from "../llm/types.js";

export interface FakeReply {
  events: StreamEvent[];
  /** Wait before the first event, in milliseconds. */
  delayMs?: number;
  error?: Error;
}

/** A scripted provider for tests: each call takes the next reply from the script. */
export class FakeProvider implements LlmProvider {
  readonly requests: ChatRequest[] = [];
  constructor(
    readonly name: string,
    private readonly script: FakeReply[],
    readonly model = `${name}-model`,
  ) {}

  async *streamChat(request: ChatRequest): AsyncIterable<StreamEvent> {
    this.requests.push(request);
    const reply = this.script.shift() ?? { events: [{ type: "text", text: "Okay." }] };
    if (reply.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, reply.delayMs);
        request.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      });
    }
    if (reply.error) throw reply.error;
    for (const event of reply.events) {
      if (request.signal?.aborted) throw new Error("aborted");
      yield event;
    }
  }
}

export const text = (value: string): StreamEvent => ({ type: "text", text: value });
export const endCall = (reason = "done"): StreamEvent => ({
  type: "tool_call",
  call: { id: "call_1", name: "end_call", arguments: JSON.stringify({ reason }) },
});
export const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };
