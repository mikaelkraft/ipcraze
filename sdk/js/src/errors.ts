export interface IPcrazeErrorOptions {
  status: number;
  detail: string;
  endpoint: string;
  retryAfterSec?: number | null;
  rawBody?: unknown;
  cause?: unknown;
}

export class IPcrazeError extends Error {
  public readonly status: number;
  public readonly detail: string;
  public readonly endpoint: string;
  public readonly retryAfterSec: number | null;
  public readonly rawBody?: unknown;

  constructor(options: IPcrazeErrorOptions) {
    super(`IPcraze API error (${options.status}) on ${options.endpoint}: ${options.detail}`);
    this.name = 'IPcrazeError';
    this.status = options.status;
    this.detail = options.detail;
    this.endpoint = options.endpoint;
    this.retryAfterSec = options.retryAfterSec ?? null;
    this.rawBody = options.rawBody;
    if (options.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
  }
}
