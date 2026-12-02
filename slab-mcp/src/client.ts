/**
 * The one door to the network.
 *
 * Nothing else in this server calls `fetch` (a test holds that), so everything slab-mcp sends goes
 * to the slab API at `config.apiUrl`, with the key in one header, and nowhere else:
 *
 *   - Paths are built with `api\`...\``, which percent-encodes every interpolated value as ONE path
 *     segment. A model-supplied id can't climb out of its route: `../../account/keys/x` becomes
 *     `..%2F..%2Faccount%2Fkeys%2Fx`, a 404, instead of a DELETE on an API key.
 *   - Redirects are refused, so the key is never replayed to another host.
 *   - Reads retry a transient failure (network, 429, 502-504) twice, honouring Retry-After. Writes
 *     never retry: a POST that timed out may have landed, and a second one adds a second copy.
 *
 * It knows nothing about cards. Endpoint knowledge lives in the tool modules; the response types
 * come from the API's own spec (`types.ts`).
 */

import type { Config } from './config.js';
import { ApiConnectionError, ApiError } from './errors.js';
import { VERSION } from './version.js';

/** A path on the slab API, built only by `api`. */
export type ApiPath = string & { readonly __apiPath: unique symbol };

/** `api\`/cards/${uuid}/market\``: each interpolated value becomes one encoded path segment. */
export function api(strings: TemplateStringsArray, ...values: Array<string | number>): ApiPath {
  let out = strings[0] ?? '';
  values.forEach((value, i) => {
    out += encodeURIComponent(String(value)) + (strings[i + 1] ?? '');
  });
  return out as ApiPath;
}

export interface RequestOptions {
  /** JSON request body. Undefined keys are stripped before sending. */
  body?: unknown;
  /** Query parameters. Undefined/null values are dropped. */
  query?: Record<string, string | number | boolean | undefined | null>;
  /**
   * A POST that only reads (every `/search` route) may retry like a GET. Never set this on a
   * write: a retried create is a duplicate.
   */
  read?: boolean;
}

/** Statuses worth one more try: rate limited, or the API's front door briefly down. */
const TRANSIENT = new Set([429, 502, 503, 504]);
const RETRIES = 2;
const BACKOFF_MS = [400, 1500];
const MAX_RETRY_AFTER_MS = 10_000;

/** Seams for tests: the network and the clock. */
export interface ClientDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/** Strip undefined values so we never send `{"brand": undefined}` -> `{"brand": null}`. */
function prune(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(prune);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = prune(v);
    }
    return out;
  }
  return value;
}

/** Retry-After in ms (seconds or an HTTP date), capped; undefined when absent or unreadable. */
function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (!header) return undefined;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : undefined;
}

/** The API's `detail`, or the raw body when it isn't JSON. Capped so an HTML error page can't flood. */
async function errorDetail(response: Response): Promise<string> {
  const body = await response.text();
  try {
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (parsed && typeof parsed === 'object' && 'detail' in parsed) {
      return (typeof parsed.detail === 'string' ? parsed.detail : JSON.stringify(parsed.detail)).slice(0, 2000);
    }
  } catch {
    // Not JSON; the text is the best detail there is.
  }
  return body.slice(0, 2000);
}

export class SlabClient {
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly config: Config,
    deps: ClientDeps = {},
  ) {
    this.fetch = deps.fetch ?? globalThis.fetch;
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async request<T>(method: string, path: ApiPath, options: RequestOptions = {}): Promise<T> {
    const text = await this.send(method, path, options, 'application/json');
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError(502, `the API answered with something that isn't JSON: ${text.slice(0, 200)}`, method, path);
    }
  }

  /** A document verbatim (the resources: /vocab, /glossary, /openapi.json). */
  async raw(path: ApiPath): Promise<string> {
    return this.send('GET', path, { read: true }, 'application/json');
  }

  private async send(method: string, path: ApiPath, options: RequestOptions, accept: string): Promise<string> {
    const url = new URL(this.config.apiUrl + path);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }

    const headers: Record<string, string> = {
      'x-api-key': this.config.apiKey,
      accept,
      'user-agent': `slab-mcp/${VERSION}`,
    };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const body = options.body === undefined ? undefined : JSON.stringify(prune(options.body));
    const retries = method === 'GET' || options.read ? RETRIES : 0;

    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetch(url, {
          method,
          headers,
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(this.config.timeoutMs),
        });
      } catch (err) {
        if (attempt < retries) {
          await this.sleep(BACKOFF_MS[attempt] ?? 1500);
          continue;
        }
        const reason =
          err instanceof Error && err.name === 'TimeoutError'
            ? `request timed out after ${this.config.timeoutMs}ms`
            : err instanceof Error
              ? err.message
              : String(err);
        throw new ApiConnectionError(this.config.apiUrl, reason);
      }

      if (response.ok) return response.status === 204 ? '' : await response.text();

      if (TRANSIENT.has(response.status) && attempt < retries) {
        await response.body?.cancel();
        await this.sleep(retryAfterMs(response) ?? BACKOFF_MS[attempt] ?? 1500);
        continue;
      }
      throw new ApiError(response.status, await errorDetail(response), method, path);
    }
  }
}
