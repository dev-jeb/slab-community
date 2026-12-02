/**
 * The boundary: slab-mcp talks to the slab API and nothing else, and no model-supplied id can
 * steer a request. Checked against the source itself, so a later change can't quietly add a
 * second network path.
 */

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { z } from 'zod';

import { ALL_TOOLS } from '../src/tools/index.js';

const SRC = new URL('../src/', import.meta.url).pathname;

async function sources(dir = SRC): Promise<Array<{ file: string; text: string }>> {
  const out: Array<{ file: string; text: string }> = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'generated') out.push(...(await sources(path)));
    } else if (entry.name.endsWith('.ts')) {
      out.push({ file: path.slice(SRC.length), text: await readFile(path, 'utf8') });
    }
  }
  return out;
}

describe('only the slab API', () => {
  it('has exactly one network call site, the client', async () => {
    const callers = (await sources()).filter(({ text }) => /\bfetch\(|this\.fetch\(|\bhttps?\.request\(|new WebSocket\(/.test(text)).map((s) => s.file);
    assert.deepEqual(callers, ['client.ts']);
  });

  it('names no host but the API\'s', async () => {
    const hosts = new Set<string>();
    for (const { text } of await sources()) {
      for (const match of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) hosts.add(match[1]!.toLowerCase());
    }
    // The API, and the collection site named in an error hint (text for the user, never fetched).
    const allowed = new Set(['api.slab.dev-jeb.com', 'collection.slab.dev-jeb.com', 'app.slab.dev-jeb.com', 'api.slab.example']);
    for (const host of hosts) assert.ok(allowed.has(host), `unexpected host in source: ${host}`);
  });

  it('runs a local command only to read the key', async () => {
    const spawners = (await sources()).filter(({ text }) => /node:child_process/.test(text)).map((s) => s.file);
    assert.deepEqual(spawners, ['credentials.ts']);
  });

  it('builds every API path with api``, so ids are encoded', async () => {
    for (const { file, text } of await sources()) {
      if (file === 'client.ts') continue;
      assert.doesNotMatch(text, /request<[^>]*>\(\s*'[A-Z]+',\s*[`'"]/, `${file} passes a raw string path; use api\`...\``);
    }
  });
});

describe('ids', () => {
  it('refuses anything but a UUID in every *_uuid argument', () => {
    for (const tool of ALL_TOOLS) {
      const shape = (tool.inputSchema as unknown as z.ZodObject<Record<string, z.ZodTypeAny>>).shape;
      for (const [field, schema] of Object.entries(shape)) {
        if (!field.endsWith('_uuid')) continue;
        for (const bad of ['../../account/keys/x', 'me', '1', 'card:11111111-1111-4111-8111-111111111111']) {
          assert.equal(schema.safeParse(bad).success, false, `${tool.name}.${field} accepted "${bad}"`);
        }
        assert.equal(schema.safeParse('11111111-1111-4111-8111-111111111111').success, true, `${tool.name}.${field} refused a UUID`);
      }
    }
  });
});
