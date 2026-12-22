import { describe, expect, it } from "vitest";
import { OpenAiCompatibleProvider } from "./openai-compatible.js";
import type { StreamEvent } from "./types.js";

function sseResponse(events: unknown[]): Response {
  const body = events.map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

describe("OpenAiCompatibleProvider", () => {
  it("streams text and assembles tool calls from deltas", async () => {
    let sentBody: Record<string, unknown> = {};
    let sentUrl = "";
    const fetchImpl = (async (url: string, init: RequestInit) => {
      sentUrl = url;
      sentBody = JSON.parse(init.body as string) as Record<string, unknown>;
      return sseResponse([
        { choices: [{ delta: { content: "Good" } }] },
        { choices: [{ delta: { content: "bye." } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "end_call", arguments: '{"rea' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'son":"done"}' } }] } }] },
        "[DONE]",
      ]);
    }) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleProvider({
      name: "gemini",
      baseUrl: "https://example.test/v1beta/openai/",
      apiKey: "test-key",
      model: "gemini-test",
      extraBody: { reasoning_effort: "minimal" },
      fetchImpl,
    });
    const events: StreamEvent[] = [];
    for await (const event of provider.streamChat({
      messages: [{ role: "user", content: "Bye" }],
      tools: [{ name: "end_call", description: "End", parameters: { type: "object" } }],
    })) {
      events.push(event);
    }

    expect(sentUrl).toBe("https://example.test/v1beta/openai/chat/completions");
    expect(sentBody).toMatchObject({ model: "gemini-test", stream: true, reasoning_effort: "minimal" });
    expect(events).toEqual([
      { type: "text", text: "Good" },
      { type: "text", text: "bye." },
      { type: "tool_call", call: { id: "c1", name: "end_call", arguments: '{"reason":"done"}' } },
      { type: "finish", reason: "unknown" },
    ]);
  });

  it("keeps parallel tool calls apart when the provider gives them all index 0", async () => {
    const fetchImpl = (async () =>
      sseResponse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "log_checkin", arguments: '{"slot":"food"}' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c2", function: { name: "create_need", arguments: '{"type":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"groceries"}' } }] } }] },
        "[DONE]",
      ])) as unknown as typeof fetch;
    const provider = new OpenAiCompatibleProvider({ name: "gemini", baseUrl: "https://x.test", apiKey: "k", model: "m", fetchImpl });
    const calls: StreamEvent[] = [];
    for await (const event of provider.streamChat({ messages: [{ role: "user", content: "I'm out of groceries" }] })) {
      if (event.type === "tool_call") calls.push(event);
    }
    expect(calls).toEqual([
      { type: "tool_call", call: { id: "c1", name: "log_checkin", arguments: '{"slot":"food"}' } },
      { type: "tool_call", call: { id: "c2", name: "create_need", arguments: '{"type":"groceries"}' } },
    ]);
  });

  it("reports HTTP errors with the status", async () => {
    const fetchImpl = (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch;
    const provider = new OpenAiCompatibleProvider({ name: "deepseek", baseUrl: "https://x.test", apiKey: "k", model: "m", fetchImpl });
    const run = async () => {
      for await (const event of provider.streamChat({ messages: [] })) void event;
    };
    await expect(run()).rejects.toThrow(/deepseek returned HTTP 429/);
  });

  it("drops a thinking level the model refuses and keeps it off for later requests", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      bodies.push(body);
      if ("reasoning_effort" in body) {
        return new Response('{"error":{"message":"Thinking level MINIMAL is not supported for this model."}}', { status: 400 });
      }
      return sseResponse([{ choices: [{ delta: { content: "Hello" } }] }, "[DONE]"]);
    }) as unknown as typeof fetch;
    const provider = new OpenAiCompatibleProvider({ name: "gemini", baseUrl: "https://x.test", apiKey: "k", model: "m", extraBody: { reasoning_effort: "minimal" }, fetchImpl });
    const collect = async () => {
      const events: StreamEvent[] = [];
      for await (const event of provider.streamChat({ messages: [{ role: "user", content: "Hi" }] })) events.push(event);
      return events;
    };
    const hello = [{ type: "text", text: "Hello" }, { type: "finish", reason: "unknown" }];
    expect(await collect()).toEqual(hello);
    expect(await collect()).toEqual(hello);
    expect(bodies.map((body) => "reasoning_effort" in body)).toEqual([true, false, false]);
  });

  it("still reports other bad requests", async () => {
    const fetchImpl = (async () => new Response("bad tools", { status: 400 })) as unknown as typeof fetch;
    const provider = new OpenAiCompatibleProvider({ name: "gemini", baseUrl: "https://x.test", apiKey: "k", model: "m", extraBody: { reasoning_effort: "low" }, fetchImpl });
    const run = async () => {
      for await (const event of provider.streamChat({ messages: [] })) void event;
    };
    await expect(run()).rejects.toThrow(/gemini returned HTTP 400: bad tools/);
  });

  it("sends Gemini's thought signature back with the tool call it came with", async () => {
    const bodies: Array<{ messages: Array<Record<string, unknown>> }> = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string) as { messages: Array<Record<string, unknown>> });
      return sseResponse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: "c1", function: { name: "end_call", arguments: '{"reason":"done"}' }, extra_content: { google: { thought_signature: "sig-1" } } },
                ],
              },
            },
          ],
        },
        "[DONE]",
      ]);
    }) as unknown as typeof fetch;
    const provider = new OpenAiCompatibleProvider({ name: "gemini", baseUrl: "https://x.test", apiKey: "k", model: "m", fetchImpl });
    const events: StreamEvent[] = [];
    for await (const event of provider.streamChat({ messages: [{ role: "user", content: "Bye" }] })) events.push(event);
    const call = events.find((event) => event.type === "tool_call");
    expect(call).toMatchObject({ call: { name: "end_call", extra: { google: { thought_signature: "sig-1" } } } });

    const toolCall = call?.type === "tool_call" ? call.call : undefined;
    for await (const event of provider.streamChat({
      messages: [
        { role: "assistant", content: "", toolCalls: [toolCall!] },
        { role: "tool", toolCallId: "c1", content: "Call ending." },
      ],
    })) void event;
    expect(bodies[1]?.messages[0]).toMatchObject({ tool_calls: [{ id: "c1", extra_content: { google: { thought_signature: "sig-1" } } }] });
  });
});
