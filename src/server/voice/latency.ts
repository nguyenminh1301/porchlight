export interface TurnLatency {
  at: string;
  channel: string;
  provider: string;
  model: string;
  /** End of the resident's speech (final prompt received) to the first token sent back. */
  firstTokenMs: number;
  fellBack: boolean;
}

export interface LatencySummary {
  provider: string;
  model: string;
  turns: number;
  p50Ms: number;
  p90Ms: number;
  maxMs: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

/** Keeps the most recent turn latencies in memory for the status endpoint. */
export class LatencyRecorder {
  private readonly turns: TurnLatency[] = [];

  constructor(private readonly capacity = 500) {}

  record(turn: TurnLatency): void {
    this.turns.push(turn);
    if (this.turns.length > this.capacity) this.turns.shift();
  }

  recent(limit = 50): TurnLatency[] {
    return this.turns.slice(-limit);
  }

  summary(): LatencySummary[] {
    const groups = new Map<string, TurnLatency[]>();
    for (const turn of this.turns) {
      const key = `${turn.provider}\u0000${turn.model}`;
      groups.set(key, [...(groups.get(key) ?? []), turn]);
    }
    return [...groups.values()].map((turns) => {
      const sorted = turns.map((turn) => turn.firstTokenMs).sort((a, b) => a - b);
      const first = turns[0]!;
      return {
        provider: first.provider,
        model: first.model,
        turns: turns.length,
        p50Ms: percentile(sorted, 50),
        p90Ms: percentile(sorted, 90),
        maxMs: sorted[sorted.length - 1] ?? 0,
      };
    });
  }
}
