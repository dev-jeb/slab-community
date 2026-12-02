/** The public picture across all of slab: the community board, its featured cards, the market index. */

import { z } from 'zod';
import { api } from '../client.js';
import { count, glossaryLines, join, money, plural, text } from '../format.js';
import type { CardOfTheDay, CardOut, CommunityBoard, CommunityFavorite, CommunityMostWanted, MarketReadingSeries, MetricInfo } from '../types.js';
import { fmv, players, run } from './lines.js';
import { READ_ONLY, defineTool } from './types.js';

type Row = Record<string, unknown>;
type CardLike = { uuid?: string; subjects?: unknown; season?: string | null; set_name?: string | null; subset?: string | null; card_number?: string | null; finish?: string | null; print_run?: number | null };

/** A community card: uuid, players, set, subset #, finish, run. */
function cardText(card: CardLike | undefined): string | undefined {
  if (!card) return undefined;
  return join(
    '  |  ',
    card.uuid ? `card:${card.uuid}` : undefined,
    players(card.subjects as string[] | undefined),
    card.set_name ?? card.season ?? undefined,
    join(' ', card.subset, card.card_number ? `#${card.card_number}` : undefined),
    card.finish ?? 'base',
    run(card.print_run),
  );
}

/** One row of any board. Boards differ in shape; each piece shows when it's there. */
function boardLine(row: Row): string {
  const card = row.card as CardLike | undefined;
  const observed = row.observed as { sales?: number; dollars?: string; window_days?: number; cards?: number | null } | undefined;
  return (
    '  ' +
    join(
      '  |  ',
      cardText(card),
      typeof row.name === 'string' ? row.name : undefined,
      fmv(row.market as Parameters<typeof fmv>[0]),
      // Hottest players: real sales in a window (the comps lane), so they ARE market activity, but
      // only the sales slab saw: "seen", never "volume".
      observed ? `${plural(observed.sales, 'sale')} seen in ${observed.window_days}d, ${money(observed.dollars)}` : undefined,
      row.trend ? `price trend ${row.trend}${row.price_trend_pct != null ? ` (${row.price_trend_pct}%)` : ''}` : undefined,
      typeof row.collector_count === 'number' ? plural(row.collector_count, 'collector') : undefined,
      typeof row.copy_count === 'number' ? plural(row.copy_count, 'copy', 'copies') : undefined,
      typeof row.count === 'number' ? (card?.uuid ? plural(row.count, 'reaction') : count(row.count)) : undefined,
      typeof row.card_count === 'number' ? plural(row.card_count, 'card') : undefined,
      typeof row.subscriber_count === 'number' ? `${plural(row.subscriber_count, 'follower')}` : undefined,
    )
  );
}

/** A featured card (card of the day, favorite, most wanted): the card, then who collects and wants it. */
function featuredLines(label: string, f: { card: CardOut; parallels: number; collectors: number; wanted_by: number } & Row): string[] {
  return [
    '',
    `${label}:`,
    `  ${cardText(f.card)}`,
    '  ' + join('  |  ', fmv(f.card.market), `${plural(f.parallels, 'printing')} in its rainbow`, `owned by ${plural(f.collectors, 'collector')}`, `wanted by ${f.wanted_by}`,
      typeof f.net_count === 'number' ? `net reactions ${f.net_count}` : undefined, typeof f.featured_on === 'string' ? `featured ${f.featured_on}` : undefined),
  ];
}

const FEATURED = ['card_of_the_day', 'favorite', 'most_wanted'] as const;

export const getCommunity = defineTool({
  name: 'get_community',
  title: 'Community boards and featured cards',
  description:
    'The public picture across all of slab in one call: catalog totals, recent activity, the card of the ' +
    'day, the community favorite (most net-positive reactions) and the most wanted card (on the most ' +
    'want lists), and the boards: most valuable raw and graded, most collected cards and players, hottest ' +
    'players, rarest owned, most reacted, popular chases, and the collector records.\n\n' +
    'Reach for this for "what is hot right now", "what do collectors want", or to show a user where their ' +
    "collection sits against everyone else's. Collectors appear only by their random slab name and a " +
    'count; never describe a person behind one.\n\n' +
    "The response embeds slab's glossary entry for each board: use that wording rather than inferring a " +
    'board from its name, and call explain_metrics for anything else. "Hottest" is counted from real sales ' +
    'in a window (not an appraisal moving), and those are the sales slab saw: say "seen", never "volume".',
  inputSchema: z.object({
    limit: z.number().int().min(1).max(50).optional().describe('Rows per board. Default 10.'),
    boards: z
      .array(z.string())
      .optional()
      .describe('Only these boards, e.g. ["hottest_players", "most_wanted"]. Omit for everything; the full payload is large. Includes "stats", "ticker", "card_of_the_day", "favorite", "most_wanted".'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const wants = (name: string) => !input.boards?.length || input.boards.includes(name);
    const [board, cotd, favorite, mostWanted] = await Promise.all([
      ctx.client.request<CommunityBoard>('GET', api`/community`, { query: { limit: input.limit ?? 10 } }),
      // A featured slot can be empty (404 until there's one); that's "none today", not an error.
      wants('card_of_the_day') ? ctx.client.request<CardOfTheDay>('GET', api`/community/card-of-the-day`).catch(() => undefined) : undefined,
      wants('favorite') ? ctx.client.request<CommunityFavorite>('GET', api`/community/favorite`).catch(() => undefined) : undefined,
      wants('most_wanted') ? ctx.client.request<CommunityMostWanted>('GET', api`/community/most-wanted`).catch(() => undefined) : undefined,
    ]);

    const lines: string[] = [];
    if (board.stats && wants('stats')) {
      lines.push('Catalog:');
      // Every catalog figure is a count.
      for (const [key, value] of Object.entries(board.stats)) {
        if (typeof value === 'number') lines.push(`  ${key}: ${count(value)}`);
      }
    }
    if (board.ticker?.length && wants('ticker')) lines.push('', 'Recent activity:', ...board.ticker.map((item) => `  ${item.text}`));
    if (cotd) lines.push(...featuredLines('Card of the day', cotd as never));
    if (favorite) lines.push(...featuredLines('Community favorite', favorite as never));
    if (mostWanted) lines.push(...featuredLines('Most wanted', mostWanted as never));

    const skip = new Set(['stats', 'ticker', 'glossary', ...FEATURED]);
    for (const [name, value] of Object.entries(board)) {
      if (skip.has(name) || !wants(name) || value === null || value === undefined) continue;
      if (Array.isArray(value)) {
        if (!value.length) continue;
        lines.push('', `${name}:`);
        for (const row of value as Row[]) {
          // most_reacted is a board per reaction, each with its own cards.
          if (Array.isArray(row.cards)) {
            lines.push(`  ${String(row.label ?? row.reaction)}:`, ...(row.cards as Row[]).map((r) => `  ${boardLine(r)}`));
          } else {
            lines.push(boardLine(row));
          }
        }
      } else if (typeof value === 'object') {
        // A record: a card and its count (top_reacted), or a collector's slab name and their count.
        const record = value as Row;
        lines.push('', `${name}:${boardLine(record).replace(/^ +/, ' ')}${
          typeof record.player === 'string' || typeof record.team === 'string' || typeof record.set_name === 'string'
            ? `  |  ${String(record.player ?? record.team ?? record.set_name)}` : ''}`);
      }
    }

    lines.push(...glossaryLines(board.glossary as Record<string, MetricInfo> | undefined));
    return text(...lines);
  },
});

export const getMarketIndex = defineTool({
  name: 'get_market_index',
  title: "The hockey card market's monthly readings",
  description:
    "slab's market index: for each month, how much hockey cards moved beyond what their age alone predicts. " +
    'Cards lose or gain value on a typical schedule as they age (the lifecycle benchmark); a reading of 0 ' +
    'means aging explains the month, positive means the market paid more than age predicts, negative less. ' +
    'Each reading rests on matched pairs of real sales, and says how many.\n\n' +
    'Reach for this for "how is the hockey card market doing" or "is the market up". `universe` picks ' +
    'raw cards (default) or sealed hobby boxes. These are slab\'s own measure with a precise meaning: the ' +
    'response embeds its glossary entries; quote them, or call explain_metrics, rather than describing the ' +
    'readings as prices rising.',
  inputSchema: z.object({
    universe: z.enum(['raw_cards', 'hobby_boxes']).optional().describe('raw_cards (ungraded singles, the default) or hobby_boxes.'),
    months: z.number().int().min(1).max(60).optional().describe('How many recent months to show. Default 12.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const series = await ctx.client.request<MarketReadingSeries>('GET', api`/market/readings`, { query: { universe: input.universe } });
    const readings = (series.readings ?? []).slice(-(input.months ?? 12));
    return text(
      `Market readings, ${series.universe ?? input.universe ?? 'raw_cards'} (move beyond the age benchmark, by month):`,
      ...readings.map((r) => `  ${r.month.slice(0, 7)}  ${r.move_vs_benchmark >= 0 ? '+' : ''}${r.move_vs_benchmark.toFixed(1)}%  (${count(r.pairs)} sale pairs${r.in_sample ? '' : ', out of sample'})`),
      ...glossaryLines(series.glossary as Record<string, MetricInfo> | undefined, { detail: true }),
    );
  },
});

export const communityTools = [getCommunity, getMarketIndex];
