import type { Config } from "../config.js";
import { OpenAiCompatibleProvider } from "./openai-compatible.js";
import type { ChatRequest, LlmProvider, StreamEvent } from "./types.js";

/** What a model call is for; each profile maps a purpose to an ordered list of providers. */
export type LlmPurpose = "conversation" | "summary" | "verification";

export interface StreamMeta {
  provider: string;
  model: string;
  /** Time from the request to the first streamed event, in milliseconds. */
  firstEventMs: number;
  fellBack: boolean;
}

export interface GatewayLogger {
  warn(details: Record<string, unknown>, message: string): void;
  info?(details: Record<string, unknown>, message: string): void;
}

const TIMED_OUT = Symbol("timed out");
/** Longest wait for the next piece of a reply before the call is given up, so a turn can never hang. */
export const DEFAULT_REPLY_TIMEOUT_MS = 12_000;

export class LlmGateway {
  constructor(
    private readonly routes: Record<LlmPurpose, LlmProvider[]>,
    private readonly firstTokenBudgetMs: number,
    private readonly logger: GatewayLogger,
    private readonly now: () => number = () => performance.now(),
    private readonly replyTimeoutMs: number = DEFAULT_REPLY_TIMEOUT_MS,
  ) {}

  providersFor(purpose: LlmPurpose): LlmProvider[] {
    return this.routes[purpose];
  }

  /**
   * Streams from the first provider for the purpose. When it fails, or sends nothing within the
   * first-token budget, and another provider is configured, the gateway switches to that one.
   */
  async *stream(
    purpose: LlmPurpose,
    request: ChatRequest,
    onMeta?: (meta: StreamMeta) => void,
  ): AsyncIterable<StreamEvent> {
    const providers = this.routes[purpose];
    if (providers.length === 0) throw new Error(`No LLM provider is configured for ${purpose}`);
    const started = this.now();

    for (const [index, provider] of providers.entries()) {
      const isLast = index === providers.length - 1;
      const attempt = new AbortController();
      const forwardAbort = () => attempt.abort();
      request.signal?.addEventListener("abort", forwardAbort, { once: true });
      const iterator = provider.streamChat({ ...request, signal: attempt.signal })[Symbol.asyncIterator]();

      let first: IteratorResult<StreamEvent> | typeof TIMED_OUT;
      try {
        first = isLast ? await this.withReplyTimeout(iterator.next(), attempt, provider.name) : await this.withBudget(iterator.next());
      } catch (error) {
        request.signal?.removeEventListener("abort", forwardAbort);
        if (request.signal?.aborted || isLast) throw error;
        this.logger.warn({ provider: provider.name, error: String(error) }, "LLM provider failed, falling back");
        continue;
      }
      if (first === TIMED_OUT) {
        attempt.abort();
        request.signal?.removeEventListener("abort", forwardAbort);
        this.logger.warn({ provider: provider.name, budgetMs: this.firstTokenBudgetMs }, "LLM first token over budget, falling back");
        continue;
      }

      onMeta?.({
        provider: provider.name,
        model: provider.model,
        firstEventMs: Math.round(this.now() - started),
        fellBack: index > 0,
      });
      try {
        if (!first.done) yield first.value;
        for (;;) {
          const next = await this.withReplyTimeout(iterator.next(), attempt, provider.name);
          if (next.done) return;
          yield next.value;
        }
      } finally {
        request.signal?.removeEventListener("abort", forwardAbort);
      }
    }
  }

  /** Runs a request to completion and returns the whole text, for summaries and checks. */
  async complete(purpose: LlmPurpose, request: ChatRequest): Promise<{ text: string; meta?: StreamMeta }> {
    let meta: StreamMeta | undefined;
    let text = "";
    for await (const event of this.stream(purpose, request, (value) => (meta = value))) {
      if (event.type === "text") text += event.text;
    }
    return { text, meta };
  }

  /** Rejects, and stops the request, when the provider sends nothing for too long. */
  private async withReplyTimeout<T>(promise: Promise<T>, attempt: AbortController, provider: string): Promise<T> {
    const result = await this.withLimit(promise, this.replyTimeoutMs);
    if (result !== TIMED_OUT) return result;
    attempt.abort();
    throw new Error(`${provider} sent nothing for ${this.replyTimeoutMs / 1000} s`);
  }

  private withBudget<T>(promise: Promise<T>): Promise<T | typeof TIMED_OUT> {
    return this.withLimit(promise, this.firstTokenBudgetMs);
  }

  private withLimit<T>(promise: Promise<T>, limitMs: number): Promise<T | typeof TIMED_OUT> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), limitMs);
    });
    promise.catch(() => undefined);
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }
}

export function createGateway(config: Config, logger: GatewayLogger): LlmGateway {
  const gemini = config.GEMINI_API_KEY
    ? new OpenAiCompatibleProvider({
        name: "gemini",
        baseUrl: config.GEMINI_BASE_URL,
        apiKey: config.GEMINI_API_KEY,
        model: config.GEMINI_MODEL,
        hedgeAfterMs: config.LLM_HEDGE_AFTER_MS,
        extraBody: config.GEMINI_REASONING_EFFORT === "default" ? {} : { reasoning_effort: config.GEMINI_REASONING_EFFORT },
        log: (details, message) => logger.info?.(details, message),
      })
    : undefined;
  const deepseek = config.DEEPSEEK_API_KEY
    ? new OpenAiCompatibleProvider({
        name: "deepseek",
        baseUrl: config.DEEPSEEK_BASE_URL,
        apiKey: config.DEEPSEEK_API_KEY,
        model: config.DEEPSEEK_MODEL,
        hedgeAfterMs: config.LLM_HEDGE_AFTER_MS,
        log: (details, message) => logger.info?.(details, message),
      })
    : undefined;
  const list = (...providers: Array<LlmProvider | undefined>) =>
    providers.filter((provider): provider is LlmProvider => provider !== undefined);

  // dev uses Gemini only, so daily work never spends on DeepSeek.
  const routes: Record<LlmPurpose, LlmProvider[]> =
    config.LLM_PROFILE === "showcase"
      ? { conversation: list(deepseek, gemini), summary: list(gemini, deepseek), verification: list(deepseek, gemini) }
      : { conversation: list(gemini), summary: list(gemini), verification: list(gemini) };
  return new LlmGateway(routes, config.LLM_FIRST_TOKEN_BUDGET_MS, logger, undefined, config.LLM_REPLY_TIMEOUT_MS);
}
