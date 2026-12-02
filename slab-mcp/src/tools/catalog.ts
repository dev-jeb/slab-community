/** Catalog tools: finding cards and products, and what a product holds and costs. */

import { z } from 'zod';
import { api } from '../client.js';
import { count, facetLines, join, money, pageHeader, plural, text } from '../format.js';
import type { CardSearchResult, SealedMarket, SealedProductOut, SealedPriceHistory, SetSearchResult, SetTopCards } from '../types.js';
import { optionalIsoDate, uuid } from './args.js';
import { DEFAULT_LIMIT, cardFilterShape, paginationShape } from './filters.js';
import { cardLine, fmv, players, run } from './lines.js';
import { READ_ONLY, defineTool } from './types.js';

export const searchCards = defineTool({
  name: 'search_cards',
  title: 'Search the card catalog',
  description:
    "Search slab's catalog of hockey cards, down to the exact parallel. This is the entry point for nearly " +
    'everything else: the `card:` uuid on each result is what get_card_pricing, get_rainbow, ' +
    'get_grading_desk and add_copy take, so search first and carry the uuid forward.\n\n' +
    'A parallel is its own card (the same slot in a different finish), so one player in one set can be ' +
    'dozens of rows. Set `collapse_parallels` to get one row per slot instead, then get_rainbow for a ' +
    "slot's printings; or narrow with `finish`, `base_only` or `numbered_max`.\n\n" +
    "Set `include_market` to attach each card's headline fair market value (slower; leave it off when you " +
    'are only identifying a card). Set `facets` for counts per dimension instead of guessing what to filter ' +
    'on next. `owned` filters to what the user has (true) or is missing (false).',
  inputSchema: z.object({
    ...cardFilterShape,
    ...paginationShape,
    collapse_parallels: z.boolean().optional().describe('One row per card slot (a base card and all its parallels) instead of one per printing.'),
    include_market: z.boolean().optional().describe('Attach fair market value to each card. Off by default; slower.'),
    owned: z.boolean().optional().describe("true = only cards the user owns a copy of, false = only ones they don't."),
    facets: z
      .array(z.string())
      .optional()
      .describe('Per-value counts for these dimensions alongside the results. The accepted dimensions are `facet_dimensions` in get_vocab.'),
    sort: z.string().optional().describe('Sort key, "-" prefix for descending (e.g. "-release"). The grammar is `card_sort_keys` in get_vocab.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const { limit = DEFAULT_LIMIT, offset = 0, owned, ...rest } = input;
    // `owned` needs to know whose collection; "me" is the key's own collector.
    const collector = owned === undefined ? undefined : ctx.collector();
    const result = await ctx.client.request<CardSearchResult>('POST', api`/cards/search`, {
      body: { ...rest, owned, collector, limit, offset },
      read: true,
    });
    const items = result.items ?? [];
    return text(
      pageHeader('cards', result.total, items.length, offset),
      '',
      ...items.map(cardLine),
      ...facetLines(result.facets as Record<string, Array<{ value: string; count: number }>> | null | undefined),
    );
  },
});

export const searchSets = defineTool({
  name: 'search_sets',
  title: 'Search card products (sets)',
  description:
    'Find a release, a product like "2025-26 Upper Deck Series 1". Each result has its `set:` uuid (for ' +
    'get_set_detail, the `release` filter, and log_break) and slug (for the `set_slug` filter on ' +
    'search_cards), its release date, how many printings it has and how many are priced, the sales slab ' +
    "saw of its cards in the last 90 days, and its latest hobby box price.\n\n" +
    'Reach for this when the user names a product rather than a player, or to scope a card search to one ' +
    'release. Newest releases come first.',
  inputSchema: z.object({
    q: z.string().optional().describe('Set name, substring match (e.g. "sp authentic").'),
    brand: z.array(z.string()).optional().describe('Brand name(s), any-of.'),
    year: z.number().int().optional().describe('Season-start year: 2025 means 2025-26.'),
    sport: z.string().optional().describe('Sport name.'),
    ...paginationShape,
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const { limit = DEFAULT_LIMIT, offset = 0, ...rest } = input;
    const result = await ctx.client.request<SetSearchResult>('POST', api`/sets/search`, {
      body: { ...rest, limit, offset },
      read: true,
    });
    const items = result.items ?? [];
    return text(
      pageHeader('sets', result.total, items.length, offset),
      '',
      ...items.map((set) =>
        join(
          '  |  ',
          `set:${set.uuid}`,
          set.name ?? set.slug,
          set.slug,
          set.release_date ? `released ${set.release_date}` : undefined,
          set.card_count != null ? plural(set.card_count, 'printing') : undefined,
          set.priced_count != null ? `${count(set.priced_count)} priced` : undefined,
          set.sales_90d != null ? `${plural(set.sales_90d, 'sale')} seen in 90d` : undefined,
          set.box_price ? `hobby box ${money(set.box_price)}` : undefined,
        ),
      ),
    );
  },
});

function sealedLine(product: SealedProductOut): string {
  const config = join(' · ', product.cards_per_pack ? `${product.cards_per_pack}/pack` : undefined,
    product.packs_per_box ? `${product.packs_per_box} packs/box` : undefined,
    product.boxes_per_case ? `${product.boxes_per_case} boxes/case` : undefined);
  return join(
    '  |  ',
    `sealed:${product.uuid}`,
    product.format,
    product.price_median != null
      ? `${money(product.price_median)}${product.sample_size != null ? ` (${plural(product.sample_size, 'sale')}${product.low_confidence ? ', thin' : ''}${product.stale ? ', stale' : ''})` : ''}`
      : 'no price yet',
    product.as_of_date ? `as of ${product.as_of_date}` : undefined,
    product.msrp != null ? `MSRP ${money(product.msrp)}` : undefined,
    config || undefined,
  );
}

export const getSetDetail = defineTool({
  name: 'get_set_detail',
  title: 'Sealed prices and top cards for a set',
  description:
    'One product at a glance: its sealed formats (hobby box, case, blaster...) with what each sells for ' +
    'and the configuration, and its most valuable single cards.\n\n' +
    'These are the two numbers behind "is this box worth opening": what the sealed product costs, against ' +
    'what the best cards in it are worth. It is NOT an expected value: the top cards are not weighted by ' +
    'pull odds, so never present a top card\'s value as what a box returns.\n\n' +
    'Pass `sealed_history` with a format (e.g. "hobby_box") to add that product\'s recent sales and its ' +
    'price series. A sealed price is a trailing-90-day median of real sales, like a card\'s: call ' +
    'explain_metrics before explaining it. `set_uuid` comes from search_sets.',
  inputSchema: z.object({
    set_uuid: uuid('Set UUID, from search_sets.'),
    top_cards: z.number().int().min(1).max(50).optional().describe('How many top cards to return. Default 10.'),
    sealed_history: z.string().optional().describe('A sealed format to add recent sales and the price series for, e.g. "hobby_box". `sealed_formats` in get_vocab lists them.'),
    history_start: optionalIsoDate('Start of the sealed price series (YYYY-MM-DD). Default: the API\'s.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const limit = input.top_cards ?? 10;
    const [sealed, top] = await Promise.all([
      ctx.client.request<SealedProductOut[]>('GET', api`/sets/${input.set_uuid}/sealed`),
      ctx.client.request<SetTopCards>('GET', api`/sets/${input.set_uuid}/top-cards`, { query: { limit } }),
    ]);

    const lines = [
      `${top.set_name ?? 'Set'}${top.season ? ` (${top.season})` : ''}`,
      '',
      'Sealed products (trailing-90-day median of sales):',
      ...(sealed.length ? sealed.map((p) => `  ${sealedLine(p)}`) : ['  (no sealed products recorded for this set)']),
      '',
      `Top ${limit} cards by fair market value (${count(top.total_priced)} of its printings are priced):`,
      ...((top.cards ?? []).map((card) =>
        '  ' +
        join(
          '  |  ',
          `card:${card.card_uuid}`,
          card.subset,
          `#${card.card_number}`,
          players(card.subjects),
          card.finish ?? 'base',
          run(card.print_run),
          fmv(card.market),
        ),
      )),
    ];

    if (input.sealed_history) {
      const product = sealed.find((p) => p.format === input.sealed_history);
      if (!product) {
        lines.push('', `No "${input.sealed_history}" product for this set. It has: ${sealed.map((p) => p.format).join(', ') || 'none'}.`);
      } else {
        const [market, history] = await Promise.all([
          ctx.client.request<SealedMarket>('GET', api`/sealed/${product.uuid}/market`, { query: { comps_limit: 10 } }),
          ctx.client.request<SealedPriceHistory>('GET', api`/sealed/${product.uuid}/price-history`, {
            query: { start: input.history_start, interval: 'weekly' },
          }),
        ]);
        const comps = market.comps ?? [];
        lines.push('', `${product.format}: recent sales (${comps.length} of ${market.total_comps ?? comps.length}):`);
        lines.push(...comps.map((c) => '  ' + join('  |  ', c.sold_date, money(c.sale_price), c.sale_type)));
        if (market.plan_limit != null) lines.push(`  (your plan shows ${market.plan_limit} sales)`);
        const points = history.points ?? [];
        lines.push('', `${product.format}: weekly price series (${points.length} points; an appraisal, not a ticker):`);
        lines.push(...points.map((p) => `  ${p.date}  ${money(p.price_median)}${p.sample_size != null ? `  (${plural(p.sample_size, 'sale')})` : ''}`));
        if (history.plan_history_start) lines.push(`  (your plan's history starts ${history.plan_history_start})`);
      }
    }

    return text(...lines);
  },
});

export const catalogTools = [searchCards, searchSets, getSetDetail];
