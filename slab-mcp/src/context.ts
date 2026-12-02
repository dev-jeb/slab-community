/**
 * The object every tool handler receives: the client, the config, and the collector to act as.
 *
 * A model cannot invent a collector UUID, so no collection tool requires one: the acting collector
 * is SLAB_COLLECTOR, or `me`, which the API reads as this key's default collector (a 404 when the
 * account has none, which `errors.ts` explains).
 */

import { type ClientDeps, SlabClient } from './client.js';
import type { Config } from './config.js';

export interface ToolContext {
  client: SlabClient;
  config: Config;
  /** The collector to act as: an explicit UUID (multi-collector accounts), else the configured one. */
  collector(override?: string): string;
}

export function createContext(config: Config, deps: ClientDeps = {}): ToolContext {
  const client = new SlabClient(config, deps);
  return {
    client,
    config,
    collector: (override) => override || config.collectorUuid,
  };
}
