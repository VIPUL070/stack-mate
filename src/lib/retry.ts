export type RetryOptions = {
  attempts?: number;                         // total tries, default 3
  baseMs?: number;                           // default 2000 -> 2s, 4s, 8s...
  isRetryable?: (err: unknown) => boolean;
  delayFromError?: (err: unknown) => number | null; // e.g. Gemini's own "retry in 12s"
  sleep?: (ms: number) => Promise<void>;     // injectable so tests don't wait
  random?: () => number;                     // injectable jitter
};

export const isTransientError = (err: unknown) => {
  const e = err as { status?: number; message?: string };
  if ([429, 500, 502, 503, 504].includes(e?.status ?? 0)) return true;
  return /429|RESOURCE_EXHAUSTED|503|UNAVAILABLE|ETIMEDOUT|ECONNRESET|timeout|rate limit/i.test(String(e?.message ?? err));
};

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { attempts = 3, baseMs = 2000, isRetryable = isTransientError, delayFromError,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === attempts - 1) break;
      const exp = baseMs * 2 ** attempt + random() * 500; // exponential backoff + jitter
      await sleep(delayFromError?.(err) ?? exp);
    }
  }
  throw lastErr;
}
