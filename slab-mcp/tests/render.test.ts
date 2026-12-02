/**
 * What each tool shows, from API responses shaped exactly as the API's own spec says.
 *
 * Every fixture here is typed with the generated wire types (`src/types.ts`), so a fixture that no
 * longer matches the API fails `npm run typecheck`, and a tool that reads a field the fixture has
 * but renders a dash fails here. That pair is what was missing in 2026-11, when three tools
 * printed dashes for prices the API was serving under new names. The values are made up.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Config } from '../src/config.js';
import { createContext } from '../src/context.js';
import { ALL_TOOLS } from '../src/tools/index.js';
import type {
  CardComps,
  CardMarket,
  CardOut,
  CardSearchResult,
  CommunityBoard,
  DashboardStats,
  GradingDesk,
  PortfolioHistory,
  SealedProductOut,
  SetTopCards,
} from '../src/types.js';

const CARD = '11111111-1111-4111-8111-111111111111';
const PARALLEL = '22222222-2222-4222-8222-222222222222';
const SET = '33333333-3333-4333-8333-333333333333';

const config: Config = {
  apiUrl: 'https://api.slab.example',
  apiKey: 'sk_test',
  keySource: 'SLAB_API_KEY',
  collectorUuid: 'me',
  writesEnabled: true,
  timeoutMs: 1000,
};

/** Run a tool against canned answers keyed by "METHOD /path"; returns its text and what it sent. */
async function run(name: string, args: Record<string, unknown>, answers: Record<string, unknown>) {
  const sent: Array<{ route: string; body?: unknown }> = [];
  const fetch = (async (url: URL, init: RequestInit) => {
    const route = `${init.method} ${url.pathname}`;
    sent.push({ route, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (!(route in answers)) return new Response(JSON.stringify({ detail: `unscripted ${route}` }), { status: 404 });
    const body = answers[route];
    return body === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const tool = ALL_TOOLS.find((t) => t.name === name);
  assert.ok(tool, `no tool ${name}`);
  const ctx = createContext(config, { fetch, sleep: async () => {} });
  const result = await tool.handler(tool.inputSchema.parse(args) as never, ctx);
  assert.ok(!result.isError, result.content[0]?.text);
  return { text: result.content.map((c) => c.text).join('\n'), sent };
}

const bedard: CardOut = {
  uuid: CARD,
  card_number: '451',
  set_name: '2023-24 Upper Deck Series 2',
  set_slug: '2023-24-upper-deck-series-2',
  season: '2023-24',
  subset: 'Young Guns',
  finish: null,
  subjects: [{ name: 'Connor Bedard', team: 'Blackhawks', subject_type: 'player' }],
  attributes: [{ name: 'Rookie' }],
  market: { fair_market_value: '189.00', grade_key: 'RAW', low_confidence: false, sample_size: 155, stale: false },
};

describe('get_card_pricing', () => {
  const market: CardMarket = {
    card_uuid: CARD,
    card_number: '451',
    subjects: ['Connor Bedard'],
    set_name: '2023-24 Upper Deck Series 2',
    subset: 'Young Guns',
    as_of_date: '2026-12-01',
    price_points: [
      { grade_key: 'PSA-10', as_of_date: '2026-12-01', window_days: 90, sample_size: 82, price_median: '625.65', low_confidence: false, method: 'trimmed_median', currency: 'USD', stale: false, price_change_30d: '-34.35' },
      { grade_key: 'RAW', as_of_date: '2026-12-01', window_days: 90, sample_size: 1, price_median: '189.00', price_low: '150.00', price_high: '260.00', low_confidence: true, method: 'median', currency: 'USD', stale: false },
    ],
    glossary: { 'pricing.fair_market_value': { label: 'Fair Market Value', summary: 'The typical recorded sale price.', detail: 'Its median over 90 days.' } },
  };
  const comps: CardComps = {
    card_uuid: CARD,
    card_number: '451',
    total: 713,
    comps: [{ sold_date: '2026-11-29', sale_price: '430.00', currency: 'USD', grade_key: 'PSA-10', sale_type: 'auction', match_status: 'matched', grade_unconfirmed: false }],
    plan_limit: null,
  };

  it('shows each grade\'s value, raw first, with its sales, drift in dollars, and the sales themselves', async () => {
    const { text } = await run('get_card_pricing', { card_uuid: CARD }, {
      [`GET /cards/${CARD}/market`]: market,
      [`GET /cards/${CARD}/comps`]: comps,
    });
    assert.match(text, /Connor Bedard · 2023-24 Upper Deck Series 2 · Young Guns #451 · base/);
    assert.ok(text.indexOf('RAW') < text.indexOf('PSA-10'), 'raw comes first');
    assert.match(text, /RAW {2}\| {2}\$189\.00 {2}\| {2}range \$150\.00-\$260\.00 {2}\| {2}1 sale \(thin\)/);
    assert.match(text, /PSA-10 {2}\| {2}\$625\.65 .*82 sales .*appraisal drift 30d -\$34\.35/);
    assert.match(text, /Recent sales \(1 of 713\)/);
    assert.match(text, /2026-11-29 {2}\| {2}\$430\.00 {2}\| {2}PSA-10 {2}\| {2}auction/);
    assert.match(text, /pricing\.fair_market_value — Fair Market Value/);
  });

  it('says when the plan cut the sales short', async () => {
    const { text } = await run('get_card_pricing', { card_uuid: CARD }, {
      [`GET /cards/${CARD}/market`]: market,
      [`GET /cards/${CARD}/comps`]: { ...comps, plan_limit: 0, comps: [] },
    });
    assert.match(text, /plan shows 0 individual sales/);
  });
});

describe('get_set_detail', () => {
  it('shows each sealed product\'s price and the top cards', async () => {
    const sealed: SealedProductOut[] = [
      { uuid: '44444444-4444-4444-8444-444444444444', set_uuid: SET, format: 'hobby_box', price_median: '139.99', sample_size: 30, low_confidence: false, stale: false, packs_per_box: 12, cards_per_pack: 12 },
    ];
    const top: SetTopCards = {
      set_uuid: SET,
      set_name: '2026-27 Upper Deck Series 1',
      total_priced: 3176,
      cards: [{ card_uuid: CARD, card_number: 'OR-31', subjects: ['Sidney Crosby'], subset: 'Outburst Retro Young Guns', finish: 'Outburst Red', print_run: 25, market: { fair_market_value: '8511.54', grade_key: 'RAW', low_confidence: false, sample_size: 3, stale: false } }],
    };
    const { text } = await run('get_set_detail', { set_uuid: SET }, {
      [`GET /sets/${SET}/sealed`]: sealed,
      [`GET /sets/${SET}/top-cards`]: top,
    });
    assert.match(text, /hobby_box {2}\| {2}\$139\.99 \(30 sales\)/);
    assert.match(text, /3,176 of its printings are priced/);
    assert.match(text, new RegExp(`card:${CARD} .*Sidney Crosby .*/25 .*FMV \\$8,511\\.54 RAW`));
  });
});

describe('get_rainbow', () => {
  it('lists every printing with its odds and its own value', async () => {
    const parallels: CardOut[] = [
      { ...bedard, market: null },
      { ...bedard, uuid: PARALLEL, finish: 'Outburst', market: null, pack_odds: [{ format: 'hobby_box', one_in: 60 as never }] },
    ];
    const priced: CardSearchResult = {
      total: 2, limit: 200, offset: 0,
      items: [bedard, { ...bedard, uuid: PARALLEL, finish: 'Outburst', market: { fair_market_value: '815.07', grade_key: 'RAW', low_confidence: false, sample_size: 16, stale: false } }],
    };
    const { text, sent } = await run('get_rainbow', { card_uuid: CARD }, {
      [`GET /cards/${CARD}/parallels`]: parallels,
      'POST /cards/search': priced,
    });
    assert.match(text, /2 printings:/);
    assert.match(text, new RegExp(`card:${PARALLEL} {2}\\| {2}Outburst {2}\\| {2}1:60 hobby box .*FMV \\$815\\.07 RAW \\(16 sales\\)`));
    assert.match(text, /base .*FMV \$189\.00/);
    assert.deepEqual((sent[1]!.body as { card_number: string }).card_number, '451');
  });
});

describe('get_grading_desk', () => {
  it('marks an estimated grade as an estimate, never as sales', async () => {
    const desk: GradingDesk = {
      card_uuid: CARD,
      raw: { fair_market_value: '189.00', grade_key: 'RAW', low_confidence: false, sample_size: 155, stale: false },
      grading_company: 'PSA',
      break_even: 'pays_at_any_grade',
      lanes: [
        { grade_key: 'PSA-10', fair_market_value: '625.65', sample_size: 82, low_confidence: false },
        { grade_key: 'PSA-9', fair_market_value: '240.00', sample_size: 0, low_confidence: true, estimate: { grade_key: 'PSA-9', fair_market_value: '240.00' } as never },
      ],
    };
    const { text } = await run('get_grading_desk', { card_uuid: CARD }, { [`GET /cards/${CARD}/grading-desk`]: desk });
    assert.match(text, /Break even \(PSA\): pays at any grade/);
    assert.match(text, /PSA-9 {2}\| {2}\$240\.00 {2}\| {2}ESTIMATE/);
  });
});

describe('get_dashboard', () => {
  it('labels copies and cards apart, and shows the as-of value series', async () => {
    const dash: DashboardStats = {
      collector: 'c',
      total_cards: 643, players: 371, teams: 37, sets: 8, duplicates: 0, breaks: 9, lots: 1,
      base_count: 581, parallel_count: 62, rookies: 106, autos: 2, relics: 0, numbered: 8, one_of_ones: 0,
      graded_count: 0, raw_count: 643,
      total_cost_basis: '954.86', portfolio_value: '1320.44', portfolio_change_7d: '-2.90',
      most_valuable: [{ uuid: PARALLEL, card_uuid: CARD, card_number: '451', set_name: '2023-24 Upper Deck Series 2', subset: 'Young Guns', subjects: ['Connor Bedard'], grade_key: 'RAW', fair_market_value: '189.00' } as never],
    } as DashboardStats;
    const history: PortfolioHistory = {
      collector_uuid: 'c', start_date: '2026-11-01', end_date: '2026-11-08', interval: 'weekly',
      points: [{ date: '2026-11-08', portfolio_value: '1309.34', cost_basis: '954.86', priced_copies: 542, total_copies: 643 }],
    };
    const { text } = await run('get_dashboard', { include_history: true }, {
      'GET /collectors/me/dashboard': dash,
      'GET /collectors/me/portfolio/history': history,
    });
    assert.match(text, /total_cards: 643/);
    assert.match(text, /portfolio_change_7d: -\$2\.90/);
    assert.match(text, new RegExp(`copy:${PARALLEL} {2}\\| {2}card:${CARD}`));
    assert.match(text, /2026-11-08 {2}\$1,309\.34 {2}cost \$954\.86 {2}\(643 copies, 542 priced\)/);
  });
});

describe('get_community', () => {
  it('reads the ticker\'s text and each board\'s nested card', async () => {
    const board: CommunityBoard = {
      stats: { total_cards: 551578, base_cards: 131893 } as never,
      ticker: [{ kind: 'sale', icon: 'x', text: 'Sale of the week: Connor McDavid — $14,100' } as never],
      most_valuable_raw: [{ card: { uuid: CARD, card_number: '451', set_name: '2023-24 Upper Deck Series 2', subjects: ['Connor Bedard'], finish: 'High Gloss', print_run: 10 }, market: { fair_market_value: '21627.01', grade_key: 'RAW', low_confidence: true, sample_size: 1, stale: false } } as never],
      hottest_players: [{ name: 'Macklin Celebrini', observed: { window_days: 30, sales: 3311, dollars: '313597.83' }, trend: 'down', price_trend_pct: -12.7 } as never],
    } as CommunityBoard;
    const { text } = await run('get_community', { boards: ['stats', 'ticker', 'most_valuable_raw', 'hottest_players'] }, { 'GET /community': board });
    assert.match(text, /base_cards: 131,893/);
    assert.match(text, /Sale of the week: Connor McDavid/);
    assert.doesNotMatch(text, /\[object Object\]/);
    assert.match(text, /Connor Bedard .*High Gloss .*\/10 .*FMV \$21,627\.01 RAW \(1 sale, thin\)/);
    assert.match(text, /Macklin Celebrini {2}\| {2}3,311 sales seen in 30d, \$313,597\.83 {2}\| {2}price trend down \(-12\.7%\)/);
  });
});

describe('collection tools act for the key\'s own collector', () => {
  it('search_cards sends `owned` with the collector it means', async () => {
    const { sent } = await run('search_cards', { q: 'bedard', owned: false }, { 'POST /cards/search': { total: 0, limit: 25, offset: 0, items: [] } });
    assert.deepEqual(sent[0]!.body, { q: 'bedard', owned: false, collector: 'me', limit: 25, offset: 0 });
  });

  it('remove_target deletes exactly the target named', async () => {
    const target = '55555555-5555-4555-8555-555555555555';
    const { sent } = await run('remove_target', { target_uuid: target }, { [`DELETE /collectors/me/targets/${target}`]: null });
    assert.equal(sent[0]!.route, `DELETE /collectors/me/targets/${target}`);
  });
});
