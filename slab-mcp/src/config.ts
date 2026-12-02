/**
 * Configuration, read from the environment exactly once at startup.
 *
 * The API key lives here and nowhere else. It is never a tool argument and is
 * never included in a tool result, so the model on the other end of the
 * transport cannot read it, echo it, or be tricked into exfiltrating it.
 */

import { type KeySource, resolveApiKey } from './credentials.js';
import { ConfigError } from './errors.js';

export const DEFAULT_API_URL = 'https://api.slab.dev-jeb.com';

/** The API's name for "the collector this key acts for" (its default collector). */
export const ME = 'me';

export interface Config {
  /** Base URL of the slab API, no trailing slash. */
  apiUrl: string;
  /** Value sent as the `x-api-key` header on every request. */
  apiKey: string;
  /** Which mechanism supplied the key. Logged at startup; never the key itself. */
  keySource: KeySource;
  /** Collector the key acts for: SLAB_COLLECTOR, else `me` (the account's default collector). */
  collectorUuid: string;
  /** Whether mutating tools are registered at all. Off unless SLAB_MCP_WRITE=1. */
  writesEnabled: boolean;
  /** Per-request HTTP timeout. */
  timeoutMs: number;
}

function truthy(value: string | undefined): boolean {
  if (!value) return false;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

/** The key travels in a header on every request, so it only travels encrypted — except to a
 *  server on this machine, which is how the API is developed. */
function apiUrlFrom(raw: string | undefined): string {
  const value = (raw?.trim() || DEFAULT_API_URL).replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`SLAB_API_URL is not a URL: "${value}".`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new ConfigError(`SLAB_API_URL must be https (http only for localhost), got "${value}". The API key is sent with every request.`);
  }
  if (url.search || url.hash) throw new ConfigError(`SLAB_API_URL must be a base URL with no query or fragment, got "${value}".`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const { key: apiKey, source: keySource } = resolveApiKey(env);

  const timeoutRaw = env.SLAB_MCP_TIMEOUT_MS?.trim();
  const timeoutMs = timeoutRaw ? Number(timeoutRaw) : 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new ConfigError(`SLAB_MCP_TIMEOUT_MS must be a positive number of milliseconds, got "${timeoutRaw}".`);
  }

  const collector = env.SLAB_COLLECTOR?.trim();
  if (collector && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(collector)) {
    throw new ConfigError(`SLAB_COLLECTOR must be a collector UUID, got "${collector}". Leave it unset to use your account's default collector.`);
  }

  return {
    apiUrl: apiUrlFrom(env.SLAB_API_URL),
    apiKey,
    keySource,
    collectorUuid: collector || ME,
    writesEnabled: truthy(env.SLAB_MCP_WRITE),
    timeoutMs,
  };
}
