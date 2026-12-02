# slab-mcp

An [MCP](https://modelcontextprotocol.io) server for [slab](https://collection.slab.dev-jeb.com), the
hockey card collection site. It gives an AI agent (Claude Code, Claude Desktop, Cursor, or anything
else that speaks MCP) slab's catalog, prices and community, and the user's own collection:

- *"What's a PSA 10 Bedard Young Guns worth, and what have they actually sold for this month?"*
- *"Show me every parallel of Celebrini's Young Guns and how rare each one is."*
- *"Is my Schaefer worth grading?"*
- *"What's my collection worth, and what's on my want list?"*
- *"What's hot in hockey cards right now?"*

Every card is catalogued down to the exact parallel (over 550,000 printings), and every price is a
median of real sales with the count it rests on, so the agent can say how sure a number is.

It runs on your machine, uses **your slab API key**, and talks to **the slab API and nothing else**.
It is **read-only by default**: the write tools are not registered unless you turn them on.

## Prerequisites

- **Node.js 20+** ([nodejs.org](https://nodejs.org))
- A **slab API key**: sign in at [collection.slab.dev-jeb.com](https://collection.slab.dev-jeb.com) and create one under your account's [API keys](https://collection.slab.dev-jeb.com/account/api-keys) (account menu → Manage account → API keys). Accounts are free.

## Install

Your MCP client runs it with `npx`; there is nothing else to install.

### Claude Code

```bash
claude mcp add slab --env SLAB_API_KEY=sk_live_your_key_here -- npx -y slab-mcp
```

### Claude Desktop, Cursor, and other config-file clients

Add this to the client's MCP config (`claude_desktop_config.json` for Claude Desktop):

```json
{
  "mcpServers": {
    "slab": {
      "command": "npx",
      "args": ["-y", "slab-mcp"],
      "env": {
        "SLAB_API_KEY": "sk_live_your_key_here"
      }
    }
  }
}
```

Restart the client. You should see a `slab` server with 16 tools (23 with writes on).

### From source

```bash
git clone https://github.com/dev-jeb/slab-community.git
cd slab-community/slab-mcp
npm install
npm run build
```

Then point your client at `node /absolute/path/to/slab-community/slab-mcp/dist/index.js` instead of
the `npx` command.

## Tools

**Read** (always available)

| Tool | What it answers |
|---|---|
| `search_cards` | Find cards: player, set, team, rookie, autograph, parallel, print run, honors. The entry point. |
| `get_card_pricing` | What one printing is worth at each grade, the sales behind it, its value series, which serials have surfaced. |
| `get_rainbow` | Every printing of a card (base and parallels) with print runs, pack odds and values. |
| `get_grading_desk` | What a card sells for raw and at each grade, by grading company. |
| `search_sets` | Find a product, with its release date, size, sales seen and hobby box price. |
| `get_set_detail` | A product's sealed prices (box, case, blaster…) and its most valuable cards. |
| `search_collection` | The user's copies, with cost basis, value and a summary. |
| `get_dashboard` | Collection totals, make-up, most valuable, rarest, hardest pulls, value over time. |
| `get_collection_sets` | The user's collection by set: copies, printings, value. |
| `get_targets` | The user's want list, with values and what they've found. |
| `search_chases` / `get_chase` | Checklists collectors follow (a player's rookies, a team, award winners), with the user's progress. |
| `get_community` | Card of the day, most wanted, community favorite, hottest players, most valuable, rarest owned, records. |
| `get_market_index` | How the hockey card market moved each month beyond what card age explains. |
| `get_vocab` | Every value the API accepts, live from the catalog. |
| `explain_metrics` | What a slab number means, in slab's own words. |

**Write** (only when `SLAB_MCP_WRITE=1`)

| Tool | What it does |
|---|---|
| `add_copy` | Record a card the user owns. |
| `update_copy` | Change a copy: grade, favorite, status, or record a sale. |
| `remove_copy` | Delete a copy record. Destructive, no undo. |
| `log_break` | Log a sealed product that was opened, so pulls get a real cost basis. |
| `log_lot` | Log a multi-card purchase, same idea. |
| `add_target` / `remove_target` | Add a card to the want list, or take one off. |

Three **resources** give the agent reference material without a tool call: `slab://vocab`,
`slab://glossary` and `slab://openapi` (the full API contract), all read live from the API.
Four **prompts** appear in your client's slash menu: `appraise-collection`, `research-player`,
`grading-decision` and `whats-hot`.

## Configuration

Every setting is an environment variable in your MCP client's `env` block. There is no config file
and no way to pass a credential as a tool argument, so the model never sees your key.

| Variable | Required | Default | Description |
|---|---|---|---|
| `SLAB_API_KEY` | one of these two | — | Your slab API key, literally. |
| `SLAB_API_KEY_COMMAND` | one of these two | — | A command that *prints* the key. See [Handling the API key](#handling-the-api-key). |
| `SLAB_API_URL` | No | `https://api.slab.dev-jeb.com` | Override for local development. Must be https (http only for localhost). |
| `SLAB_COLLECTOR` | No | your account's default | Collector UUID to act as, for an account with several. |
| `SLAB_MCP_WRITE` | No | `0` | Set to `1` to register the write tools. |
| `SLAB_MCP_TIMEOUT_MS` | No | `30000` | Per-request HTTP timeout. |

### Handling the API key

Pasting the key straight into your MCP client config works, and for CI or a container it is the
right answer. On a workstation there is a better one, for a reason specific to agents.

The usual objection to a key in a config file is plaintext-at-rest — but `~/.claude.json` is already
`0600`, so the OS is not the weak point. The weak point is that **the agent can read its own
config**. Ask Claude Code to debug a flaky MCP server and a perfectly reasonable next step is to
read that file, at which point a live credential is in a transcript, in scrollback, and in whatever
that conversation gets pasted into. Nothing was breached; the key leaked sideways through ordinary
use.

So prefer `SLAB_API_KEY_COMMAND`, which holds an *instruction* instead of a credential:

```bash
# store the key once, in the OS keychain
security add-generic-password -s slab-mcp -a "$USER" -w   # macOS; prompts for the key

claude mcp add slab -s user \
  -e SLAB_API_KEY_COMMAND='security find-generic-password -s slab-mcp -w' \
  -- npx -y slab-mcp
```

Now `~/.claude.json` contains a lookup command, and the secret lives behind the OS keychain. The
same seam works with anything that prints a secret to stdout:

| Backend | Command |
|---|---|
| macOS Keychain | `security find-generic-password -s slab-mcp -w` |
| 1Password | `op read "op://Private/slab/credential"` |
| pass | `pass show slab/api-key` |
| Vault | `vault kv get -field=key secret/slab` |

slab-mcp depends on none of them — it runs whatever you give it and reads stdout, so a backend it
has never heard of works too.

Two more things worth doing, both of which slab already supports:

- **Mint a dedicated key for the MCP** and name it (your account's [API keys](https://collection.slab.dev-jeb.com/account/api-keys)). Keys carry
  a label and `last_used_dt` and revoke individually, so an agent-held key can be killed without
  disturbing your CLI or scripts, and you can see when it was last used.
- **Leave writes off** unless you need them. A read-only key-holder cannot damage your collection
  regardless of what the agent is talked into.

Notes: if both variables are set, `SLAB_API_KEY` wins — explicit beats indirect, and the startup log
names the source (never the value) so a forgotten shell export shadowing your keychain is visible
rather than a mystery 401. Don't inline a secret in the command itself; a failing command is echoed
back in the error so you can debug it.

### Enabling writes

```json
"env": {
  "SLAB_API_KEY": "sk_live_your_key_here",
  "SLAB_MCP_WRITE": "1"
}
```

With this off, the seven write tools are never registered, so the agent cannot call them: a stronger
guarantee than telling it not to. With it on, each write tool declares the MCP annotations
(`readOnlyHint`, `destructiveHint`) that let your client ask you before it runs. Whether your client
actually asks is up to your client.

## Only the slab API

slab-mcp is a client of the slab API and nothing more. Each of these is held by a test in
`tests/boundary.test.ts` or `tests/client.test.ts`, so a later change can't quietly undo it:

- **One network door.** Only `src/client.ts` makes requests, and only to `SLAB_API_URL`. The source
  names no other host.
- **The key stays in one header.** It goes in `x-api-key` on each request, over https, and is never
  a tool argument, never in a tool result, and never in an error. Requests refuse redirects, so the
  key is never replayed to another host.
- **A model can't steer a request.** Every id argument must be a UUID, and every id is encoded as a
  single path segment, so `../../account/keys/…` passed as a copy id is refused, not a request to
  another route.
- **No retried writes.** Reads ride out a brief outage (two retries, honouring `Retry-After`); a
  write is sent once, because a create that timed out may have landed.
- **The only local command it runs** is your `SLAB_API_KEY_COMMAND`, once, to read the key.

## How the tools are designed

**Task-shaped, not endpoint-shaped.** The slab API has 84 routes; this server exposes 23 tools. Each
answers a question a person asks, folding several endpoints where that's the natural unit:
`get_card_pricing` is `/market` + `/comps` + `/price-history` + `/serials`, because "what's it worth"
is one question.

**Results are formatted, not dumped.** A tool result is spent out of the agent's context window, so
results render one entity per line with a labelled id first (`card:`, `copy:`, `set:`, `chase:`,
`target:`): the id is what the agent carries to the next call, and a copy id fed to a card tool is a
404. Every paged result says how many rows exist.

**Nothing enumerable or explanatory is written down here.** `get_vocab` serves accepted values (the
catalog grows with every set) and `explain_metrics` serves what a number means. Responses that embed
their own glossary render it beside the numbers, so the agent uses slab's wording instead of
inventing its own.

Two rules from the slab data model are written into the tool descriptions, because getting them
wrong produces a confident false statement about someone's money:

- **A price is an appraisal, not a ticker.** A fair market value is a median of the trailing 90 days
  of sales, so the difference between two of them is how the *appraisal* drifted, not what the
  market did. What happened in a window comes from counting the sales.
- **The collection's value series is as-of.** It steps up when the user buys a card, so the
  difference between two points mixes purchases with price movement and is not a return.

## Staying in step with the API

The response types are not hand-written. `src/generated/api.ts` is generated from the API's own
OpenAPI spec (`api/openapi.json`), and every tool reads responses through those types, so a field the
API renames fails `npm run typecheck`. The tests' sample responses are typed the same way, and each
tool's test checks the value actually appears in what it renders.

```bash
npm run api:sync     # re-read the live spec, regenerate the types; then typecheck and test
npm run api:check    # exit 1 if the live spec differs from the committed snapshot
```

CI does this every Monday against the live API (`.github/workflows/slab-mcp.yml`); with a
`SLAB_API_KEY` repository secret it also runs the live smoke test.

## Extending it

The whole surface is a registry. Adding a tool is a new module plus one line:

```
src/
  tools/
    index.ts       <- THE REGISTRY: read tools, write tools, registration loop
    types.ts       <- the ToolModule contract + annotation presets
    args.ts        <- shared inputs: UUIDs, dates, the collector, grade keys
    filters.ts     <- the shared card filter grammar, defined once
    lines.ts       <- one entity on one line
    catalog.ts  pricing.ts  collection.ts  chases.ts  community.ts  meta.ts  writes.ts
  resources/index.ts   <- add a resource: one entry in RESOURCES
  prompts/index.ts     <- add a prompt: one entry in PROMPTS
  client.ts        <- the one network door: paths, auth, timeouts, retries
  types.ts         <- wire types by name, aliases into generated/api.ts
  index.ts         <- wiring only. Adding a tool never touches this file.
```

```ts
export const getMyThing = defineTool({
  name: 'get_my_thing',
  title: 'Get my thing',
  description: 'When to call this, and what the numbers mean. Name the tool that produces any UUID this one takes.',
  inputSchema: z.object({
    thing_uuid: uuid('Thing UUID, from search_things.'),
  }),
  annotations: READ_ONLY,   // or CREATES / UPDATES / DELETES
  mutates: false,           // true puts it behind SLAB_MCP_WRITE
  async handler(input, ctx) {
    const thing = await ctx.client.request<Thing>('GET', api`/things/${input.thing_uuid}`);
    return text(`...`);
  },
});
```

Then add it to the array in `tools/index.ts`, a typed sample response in `tests/render.test.ts`, and
a call in `scripts/smoke.mjs`. `npm test` enforces the rest: unique snake_case names, descriptions
substantial enough to route on, a `.describe()` on every input, `mutates` agreeing with
`readOnlyHint`, destructive tools marked destructive, UUID-only id arguments, `api\`…\`` for every
path, and no tool description that hardcodes a catalog vocabulary or calls appraisal drift a market
move.

## Development

```bash
npm install
npm run dev                    # run against the API without building
npm test                       # offline: no network, no key, no server
npm run typecheck              # sources and tests
npm run build
SLAB_API_KEY=... npm run smoke # build, then call every read tool against the live API
```

**Never write to stdout.** In a stdio MCP server, stdout is the protocol: one stray `console.log`
corrupts the JSON-RPC stream and the client drops the connection with an error that points nowhere
near the cause. Diagnostics go to stderr, which your client shows as the server's log.

To inspect the server by hand:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

## Releasing

Publishing runs on [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC).
There is **no `NPM_TOKEN` anywhere in this repo** — the workflow mints a short-lived identity token
that npm exchanges for a credential good for one publish, and attaches a provenance attestation
linking the tarball to the exact commit that built it. Nothing long-lived exists to leak.

The trusted publisher is configured as:

```
dev-jeb/slab-community  ->  slab-mcp-publish.yml  ->  env npm-publish  ->  npm publish
```

**All four of those must agree**, and the workflow filename is load-bearing: npm matches on the
filename alone (no path, and it must live directly in `.github/workflows/`). Renaming or moving
`slab-mcp-publish.yml` breaks publishing with an auth error that never mentions the filename, so
change the npm side first. The `environment: npm-publish` line in the publish job is what puts the
environment claim in the OIDC token — remove it and npm rejects the publish.

One publish workflow per tool, matching this repo's one-directory-one-tool rule: a new publishable
tool gets its own `<tool>-publish.yml` and its own trusted publisher, and nothing here changes.

Two remaining one-time steps:

1. **OIDC cannot perform a package's first publish** — npm requires the package to exist before a
   trusted publisher can be attached. Run `cd slab-mcp && npm publish` once by hand, logged in as
   the package owner. Every release after that goes through CI.
2. GitHub → **Settings → Environments → `npm-publish`** → add yourself as a required reviewer, so
   each release pauses for a human click and a mistaken tag cannot ship on its own.

After that, releasing is:

```bash
# bump "version" in slab-mcp/package.json, run the live smoke test, then:
SLAB_API_KEY=... npm run smoke
git commit -am "slab-mcp 0.3.1"
git tag slab-mcp-v0.3.1
git push origin main slab-mcp-v0.3.1
```

The tag is namespaced per tool, so each directory in this repo releases on its own schedule. The
workflow re-runs typecheck, tests, and build, and refuses to publish if the tag disagrees with
`package.json` — npm never lets a version number be reused, so that mistake is unfixable.

## Limits and caveats

- Read-only unless you opt in, and it acts for one collector at a time.
- No caching: every tool call is a live request. `slab://openapi` is large; fetch it deliberately.
- stdio transport only. It runs on your machine next to your agent; it is not a hosted service.
- Tool inputs cover the well-trodden part of slab's filter grammar. The full contract is always
  `GET /openapi.json`; if this server and the spec disagree, the spec is right.

## License

MIT, same as the rest of this repo.

Maintained by [@dev-jeb](https://github.com/dev-jeb).
