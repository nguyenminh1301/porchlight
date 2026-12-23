import type { TranscriptLine } from "../calls/repository.js";

interface LiveCall {
  lines: TranscriptLine[];
  /** What the agent is saying right now, before the sentence is finished. */
  speaking: string;
}

/**
 * The transcript of phone calls in progress, kept in memory so the Live call screen can follow
 * along. The database gets the full transcript when the call ends.
 */
export class LiveRegistry {
  private readonly calls = new Map<string, LiveCall>();

  start(callId: string): void {
    this.calls.set(callId, { lines: [], speaking: "" });
  }

  agentText(callId: string, token: string, last: boolean, now: Date): void {
    const call = this.calls.get(callId);
    if (!call) return;
    call.speaking += token;
    if (last && call.speaking.trim()) {
      call.lines.push({ at: now.toISOString(), speaker: "agent", text: call.speaking.trim() });
      call.speaking = "";
    } else if (last) call.speaking = "";
  }

  residentText(callId: string, text: string, now: Date): void {
    this.calls.get(callId)?.lines.push({ at: now.toISOString(), speaker: "resident", text });
  }

  event(callId: string, text: string, icon: string, tone: "red" | "pine", now: Date): void {
    this.calls.get(callId)?.lines.push({ at: now.toISOString(), speaker: "event", text, icon, tone });
  }

  get(callId: string): { lines: TranscriptLine[]; speaking: string } | undefined {
    const call = this.calls.get(callId);
    return call ? { lines: [...call.lines], speaking: call.speaking } : undefined;
  }

  end(callId: string): void {
    this.calls.delete(callId);
  }
}
