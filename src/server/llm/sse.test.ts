import { describe, expect, it } from "vitest";
import { readSseData } from "./sse.js";

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

describe("readSseData", () => {
  it("joins events split across network chunks", async () => {
    const events: string[] = [];
    for await (const data of readSseData(streamOf('data: {"a"', ":1}\r\n\r\ndata: [DONE]\n\n"))) events.push(data);
    expect(events).toEqual(['{"a":1}', "[DONE]"]);
  });

  it("ignores comments and other fields", async () => {
    const events: string[] = [];
    for await (const data of readSseData(streamOf(": keep-alive\n\nevent: x\ndata: one\n\n"))) events.push(data);
    expect(events).toEqual(["one"]);
  });
});
