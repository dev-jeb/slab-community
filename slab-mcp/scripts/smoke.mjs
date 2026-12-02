#!/usr/bin/env node
// A live check of the BUILT server, the way an MCP client uses it: start `dist/index.js` over
// stdio, run the handshake, list the tools, and call every read tool against the real slab API.
// Each call must succeed and must show the thing that tool exists to show (a price, a sale, a
// row), which is what caught the 2026-11 renames that left three tools printing dashes.
//
//   SLAB_API_KEY=... npm run smoke            # read tools only; nothing is written
//   SLAB_API_KEY=... npm run smoke -- --show  # and print what each tool answered
//
// Needs a key and the network, so it is not part of `npm test`. Run it before every release.

import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.SLAB_API_KEY && !process.env.SLAB_API_KEY_COMMAND) {
  console.error('Set SLAB_API_KEY (or SLAB_API_KEY_COMMAND) to run the smoke test.');
  process.exit(2);
}

const child = spawn(process.execPath, [join(root, 'dist', 'index.js')], {
  env: { ...process.env, SLAB_MCP_WRITE: '0' },
  stdio: ['pipe', 'pipe', 'inherit'],
});

let buffer = '';
const waiting = new Map();
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line); // anything that isn't JSON-RPC on stdout is itself a failure
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  }
});

let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method}: no answer in 60s`)), 60_000);
    waiting.set(id, (message) => {
      clearTimeout(timer);
      message.error ? reject(new Error(`${method}: ${JSON.stringify(message.error)}`)) : resolve(message.result);
    });
  });
}

const failures = [];
async function call(name, args, mustShow) {
  const started = Date.now();
  const result = await rpc('tools/call', { name, arguments: args });
  const text = result.content?.map((c) => c.text).join('\n') ?? '';
  const ms = Date.now() - started;
  const missing = result.isError ? 'returned an error' : mustShow.find((pattern) => !pattern.test(text));
  console.log(`${missing ? 'FAIL' : 'ok  '} ${name} (${ms} ms)${missing ? `: ${missing}` : ''}`);
  if (process.argv.includes('--show')) console.log(text.replace(/^/gm, '      '));
  if (missing) {
    failures.push(name);
    console.log(text.slice(0, 1500).replace(/^/gm, '      '));
  }
  return text;
}
const first = (text, kind) => text.match(new RegExp(`${kind}:([0-9a-f-]{36})`))?.[1];

try {
  const init = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'slab-mcp-smoke', version: '1' },
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  console.log(`server ${init.serverInfo.name} ${init.serverInfo.version}`);
  const { tools } = await rpc('tools/list', {});
  console.log(`${tools.length} tools: ${tools.map((t) => t.name).join(', ')}`);

  const money = /\$\d/;
  const cards = await call('search_cards', { q: 'Bedard Young Guns', include_market: true, limit: 5 }, [/card:/, money]);
  await call('search_cards', { subject: 'Celebrini', rookie: true, collapse_parallels: true, facets: ['set'], limit: 3 }, [/card:/, /Facets:/]);
  const card = first(cards, 'card');
  await call('get_card_pricing', { card_uuid: card, include_history: true, include_serials: true, comps_limit: 5 }, [/RAW\s+\|\s+\$\d/, /Recent sales/, /\d{4}-\d{2}-\d{2}\s+\|\s+\$\d/, /Value series/]);
  await call('get_rainbow', { card_uuid: card }, [/printings:/, /card:.*base.*FMV \$/]);
  await call('get_grading_desk', { card_uuid: card }, [/Raw: FMV \$/, /PSA-10/]);
  const sets = await call('search_sets', { q: 'upper deck series 1', limit: 5 }, [/set:/, /hobby box \$/]);
  await call('get_set_detail', { set_uuid: first(sets, 'set'), top_cards: 5, sealed_history: 'hobby_box' }, [/hobby_box\s+\|\s+\$\d/, /card:.*FMV \$/, /weekly price series/]);
  await call('search_collection', { limit: 5 }, [/copies|copy:/]);
  await call('get_dashboard', { include_history: true }, [/total_cards/, /Value, as of each date/]);
  await call('get_collection_sets', { limit: 5 }, [/sets/]);
  await call('get_targets', {}, [/targets/]);
  const chases = await call('search_chases', { limit: 5 }, [/chase:/]);
  await call('get_chase', { chase_uuid: first(chases, 'chase'), limit: 5 }, [/slots|You own/]);
  await call('get_community', { limit: 3 }, [/Catalog:/, /Card of the day|Community favorite|Most wanted/, /hottest_players/, /sales seen/]);
  await call('get_market_index', { months: 6 }, [/\d{4}-\d{2}\s+[+-]\d/, /sale pairs/]);
  await call('get_vocab', { fields: ['copy_statuses', 'grading_companies'] }, [/copy_statuses/]);
  await call('explain_metrics', { search: 'fair market' }, [/—/]);

  // Bad input is refused before it reaches the API.
  const bad = await rpc('tools/call', { name: 'get_card_pricing', arguments: { card_uuid: '../../account/keys/x' } });
  const refused = bad.isError || /uuid|UUID/.test(JSON.stringify(bad));
  console.log(`${refused ? 'ok  ' : 'FAIL'} a non-UUID id is refused`);
  if (!refused) failures.push('uuid validation');
} catch (err) {
  failures.push(String(err));
  console.error(err);
} finally {
  child.kill();
}

if (failures.length) {
  console.error(`\n${failures.length} failed: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('\nall read tools answered with data');
