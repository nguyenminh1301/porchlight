interface HedgeOptions {
  /** Send a second, identical request when the first has not answered after this long. */
  hedgeAfterMs: number;
  /** Wait before the second request when the first one failed. */
  retryDelayMs: number;
  signal?: AbortSignal;
}

const isRetryable = (status: number) => status === 429 || status >= 500;

/**
 * Sends a request and, if it is slow or fails, one more; the first good answer wins and the other
 * request is cancelled. The model behind a call sometimes stalls for many seconds on one request
 * while the next is answered at once, and a caller on the phone should not wait for the slow one.
 */
export function hedgedFetch(send: (signal: AbortSignal) => Promise<Response>, options: HedgeOptions): Promise<Response> {
  const { hedgeAfterMs, retryDelayMs, signal } = options;
  const attempts: AbortController[] = [];
  let running = 0;
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      settled = true;
      clearTimeout(timer);
      settle();
    };
    const scheduleNext = (delayMs: number) => {
      clearTimeout(timer);
      timer = setTimeout(start, delayMs);
    };
    const onFailure = (settle: () => void) => {
      if (signal?.aborted) finish(settle);
      else if (attempts.length < 2) scheduleNext(retryDelayMs);
      else if (running === 0) finish(settle);
    };
    const start = () => {
      const attempt = new AbortController();
      attempts.push(attempt);
      running += 1;
      send(signal ? AbortSignal.any([signal, attempt.signal]) : attempt.signal).then(
        (response) => {
          running -= 1;
          if (settled) {
            void response.body?.cancel().catch(() => undefined);
          } else if (isRetryable(response.status)) {
            onFailure(() => resolve(response));
          } else {
            finish(() => resolve(response));
            for (const other of attempts) if (other !== attempt) other.abort();
          }
        },
        (error: Error) => {
          running -= 1;
          if (!settled) onFailure(() => reject(error));
        },
      );
    };
    start();
    scheduleNext(hedgeAfterMs);
  });
}
