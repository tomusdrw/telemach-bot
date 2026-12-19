export interface ErrorContext {
  provider: 'openrouter' | 'resend' | 'telegram' | 'db';
  detail?: unknown;
}

// Never interpolate exception messages, stacks or arbitrary codes into diagnostics.
// HTTP clients can include credentials, URL parameters or response bodies in them.
const requestFailures = new Map([
  ['ENOTFOUND', 'DNS lookup failed'],
  ['EAI_AGAIN', 'Temporary DNS failure'],
  ['ECONNRESET', 'Connection reset'],
  ['ECONNREFUSED', 'Connection refused'],
  ['ENETUNREACH', 'Network unreachable'],
  ['ETIMEDOUT', 'Request timed out'],
  ['UND_ERR_CONNECT_TIMEOUT', 'Connection timed out'],
  ['ABORT_ERR', 'Request aborted'],
  ['ERR_INVALID_URL', 'Invalid URL'],
  ['ERR_TLS_CERT_ALTNAME_INVALID', 'TLS hostname mismatch'],
  ['CERT_HAS_EXPIRED', 'TLS certificate expired'],
  ['ERR_STREAM_PREMATURE_CLOSE', 'Response stream interrupted'],
]);

export function requestFailureReason(error: unknown): string {
  if (!(error instanceof Error)) return 'Request failed';
  // Node's fetch wraps transport errors in a TypeError with a cause.
  for (const err of [error, error.cause]) {
    if (!(err instanceof Error)) continue;
    if (err.name === 'TimeoutError') return 'Request timed out';
    if (err.name === 'AbortError') return 'Request aborted';
    if (err instanceof SyntaxError) return 'Invalid response syntax';
    if ('code' in err && typeof err.code === 'string') {
      const reason = requestFailures.get(err.code);
      if (reason) return reason;
    }
  }
  return 'Request failed';
}

export class TransientError extends Error {
  readonly provider: ErrorContext['provider'];
  readonly detail: unknown;
  constructor(message: string, ctx: ErrorContext) {
    super(message);
    this.name = 'TransientError';
    this.provider = ctx.provider;
    this.detail = ctx.detail;
  }
}

export class FatalError extends Error {
  readonly provider: ErrorContext['provider'];
  readonly detail: unknown;
  constructor(message: string, ctx: ErrorContext) {
    super(message);
    this.name = 'FatalError';
    this.provider = ctx.provider;
    this.detail = ctx.detail;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface RetryOptions {
  delaysMs: number[]; // e.g. [500, 2000, 8000]
}

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof TransientError) || attempt >= opts.delaysMs.length) {
        throw err;
      }
      await sleep(opts.delaysMs[attempt]!);
      attempt += 1;
    }
  }
}
