/**
 * The network door (`client.ts`) and the config that feeds it. Offline: `fetch` and the clock are
 * fakes, so these run with no key and no network.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { SlabClient, api } from '../src/client.js';
import { type Config, loadConfig } from '../src/config.js';
import { ApiConnectionError, ApiError, ConfigError, toToolError } from '../src/errors.js';
import { VERSION } from '../src/version.js';

const KEY = 'sk_live_test_secret';
const config: Config = {
  apiUrl: 'https://api.slab.example',
  apiKey: KEY,
  keySource: 'SLAB_API_KEY',
  collectorUuid: 'me',
  writesEnabled: false,
  timeoutMs: 1000,
};

interface Call {
  url: URL;
  init: RequestInit;
}

/** A fetch that answers from a script, one response (or thrown error) per call. */
function fakeFetch(script: Array<Response | Error>) {
  const calls: Call[] = [];
  const fetch = (async (url: URL, init: RequestInit) => {
    calls.push({ url, init });
    const next = script.shift();
    if (!next) throw new Error('fake fetch: no more responses scripted');
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function client(script: Array<Response | Error>) {
  const sleeps: number[] = [];
  const { fetch, calls } = fakeFetch(script);
  return { client: new SlabClient(config, { fetch, sleep: async (ms) => void sleeps.push(ms) }), calls, sleeps };
}

describe('paths', () => {
  it('encodes every interpolated value as one segment, so an id cannot climb to another route', async () => {
    const hostile = '../../account/keys/0';
    assert.equal(api`/cards/${hostile}/market`, '/cards/..%2F..%2Faccount%2Fkeys%2F0/market');
    const { client: c, calls } = client([json({})]);
    await c.request('DELETE', api`/collectors/me/copies/${hostile}`);
    assert.equal(calls[0]!.url.pathname, '/collectors/me/copies/..%2F..%2Faccount%2Fkeys%2F0');
  });

  it('sends only to the configured API, with the key in one header and the version in the user agent', async () => {
    const { client: c, calls } = client([json({ ok: true })]);
    await c.request('GET', api`/vocab`, { query: { a: 1, b: undefined, c: null } });
    const { url, init } = calls[0]!;
    assert.equal(url.origin, 'https://api.slab.example');
    assert.equal(url.search, '?a=1');
    const headers = init.headers as Record<string, string>;
    assert.equal(headers['x-api-key'], KEY);
    assert.equal(headers['user-agent'], `slab-mcp/${VERSION}`);
  });

  it('refuses redirects, so the key is never replayed to another host', async () => {
    const { client: c, calls } = client([json({})]);
    await c.request('GET', api`/vocab`);
    assert.equal(calls[0]!.init.redirect, 'error');
  });

  it('drops undefined body keys rather than sending nulls', async () => {
    const { client: c, calls } = client([json({})]);
    await c.request('POST', api`/cards/search`, { body: { q: 'bedard', brand: undefined } });
    assert.equal(calls[0]!.init.body, '{"q":"bedard"}');
  });
});

describe('retries', () => {
  it('retries a read through a brief outage, honouring Retry-After', async () => {
    const { client: c, calls, sleeps } = client([
      json({ detail: 'busy' }, 429, { 'retry-after': '2' }),
      json({ detail: 'down' }, 503),
      json({ fine: true }),
    ]);
    assert.deepEqual(await c.request('GET', api`/community`), { fine: true });
    assert.equal(calls.length, 3);
    assert.deepEqual(sleeps, [2000, 1500]);
  });

  it('retries a read-only POST (a search) like a GET', async () => {
    const { client: c, calls } = client([new TypeError('socket hang up'), json({ items: [] })]);
    await c.request('POST', api`/cards/search`, { body: {}, read: true });
    assert.equal(calls.length, 2);
  });

  it('never retries a write: a create that timed out may have landed', async () => {
    const { client: c, calls } = client([json({ detail: 'down' }, 503), json({ uuid: 'dup' })]);
    await assert.rejects(c.request('POST', api`/collectors/me/copies`, { body: {} }), (err) => err instanceof ApiError && err.status === 503);
    assert.equal(calls.length, 1);
  });

  it('gives up after two retries and says it could not connect', async () => {
    const { client: c, calls } = client([new TypeError('a'), new TypeError('b'), new TypeError('c')]);
    await assert.rejects(c.request('GET', api`/vocab`), ApiConnectionError);
    assert.equal(calls.length, 3);
  });

  it('does not retry a client error', async () => {
    const { client: c, calls } = client([json({ detail: 'no such card' }, 404)]);
    await assert.rejects(c.request('GET', api`/cards/x/market`), (err) => err instanceof ApiError && err.detail === 'no such card');
    assert.equal(calls.length, 1);
  });
});

describe('answers', () => {
  it('reads an empty 204 as nothing', async () => {
    const { client: c } = client([new Response(null, { status: 204 })]);
    assert.equal(await c.request('DELETE', api`/collectors/me/targets/x`), undefined);
  });

  it('turns a 200 that is not JSON into an error the model can read', async () => {
    const { client: c } = client([new Response('<html>gateway</html>', { status: 200 })]);
    await assert.rejects(c.request('GET', api`/vocab`), (err) => err instanceof ApiError && /isn't JSON/.test(err.detail));
  });

  it('never puts the key in an error the model sees', async () => {
    const { client: c } = client([json({ detail: 'unknown key' }, 401)]);
    try {
      await c.request('GET', api`/account`);
      assert.fail('expected an error');
    } catch (err) {
      const text = toToolError(err).content[0]!.text;
      assert.ok(!text.includes(KEY));
      assert.match(text, /Do not retry/);
    }
  });
});

describe('config', () => {
  const env = (o: Record<string, string>) => ({ SLAB_API_KEY: 'sk_test', ...o }) as NodeJS.ProcessEnv;

  it('acts for the key\'s own collector unless told otherwise', () => {
    assert.equal(loadConfig(env({})).collectorUuid, 'me');
    const uuid = '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b';
    assert.equal(loadConfig(env({ SLAB_COLLECTOR: uuid })).collectorUuid, uuid);
  });

  it('refuses a collector that is not a UUID', () => {
    assert.throws(() => loadConfig(env({ SLAB_COLLECTOR: '../account' })), ConfigError);
  });

  it('sends the key only over https, or plain http to this machine', () => {
    assert.throws(() => loadConfig(env({ SLAB_API_URL: 'http://api.slab.dev-jeb.com' })), ConfigError);
    assert.throws(() => loadConfig(env({ SLAB_API_URL: 'not a url' })), ConfigError);
    assert.throws(() => loadConfig(env({ SLAB_API_URL: 'https://api.example?x=1' })), ConfigError);
    assert.equal(loadConfig(env({ SLAB_API_URL: 'http://localhost:8000/' })).apiUrl, 'http://localhost:8000');
  });
});
