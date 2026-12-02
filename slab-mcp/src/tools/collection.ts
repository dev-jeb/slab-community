/** Read tools for the user's own collection: their copies, totals, sets, and want list. */

import { z } from 'zod';
import { api } from '../client.js';
import { facetLines, glossaryLines, join, metric, money, pageHeader, plural, text } from '../format.js';
import type { CardCopyOut, CollectionResult, DashboardStats, HighlightCard, MetricInfo, PortfolioHistory, SetGroupResult, TargetList } from '../types.js';
import { collectorArg } from './args.js';
import { DEFAULT_LIMIT, cardFilterShape, paginationShape } from './filters.js';
import { fmv, players, run } from './lines.js';
import { READ_ONLY, defineTool } from './types.js';

function copyLine(copy: CardCopyOut): string {
  const card = copy.card;
  const grade = copy.grading_company ? `${copy.grading_company} ${copy.grade ?? ''}`.trim() : 'raw';
  return join(
    '  |  ',
    `copy:${copy.uuid}`,
    `card:${copy.card_uuid}`,
    card?.set_name ?? card?.season ?? undefined,
    card?.subset,
    card ? `#${card.card_number}` : undefined,
    players(card?.subjects),
    card?.finish ?? 'base',
    copy.serial_number && card?.print_run ? `${copy.serial_number}/${card.print_run}` : run(card?.print_run),
    grade,
    copy.quantity > 1 ? `x${copy.quantity}` : undefined,
    `cost ${money(copy.cost_basis)}`,
    copy.market?.fair_market_value ? `FMV ${money(copy.market.fair_market_value)}` : 'no value yet',
    copy.status !== 'in_collection' ? copy.status : undefined,
    copy.status === 'sold' && copy.sale_price ? `sold ${money(copy.sale_price)}` : undefined,
    copy.is_favorite ? 'favorite' : undefined,
    copy.storage_location ?? undefined,
  );
}

export const searchCollection = defineTool({
  name: 'search_collection',
  title: "Search the user's collection",
  description:
    'Search the physical copies the user owns. Takes the card filter grammar from search_cards plus ' +
    'copy-level filters (grade, status, favorites, acquisition, storage), and ends with a financial ' +
    'summary across every match, not just the page shown.\n\n' +
    'Each row is one physical copy, so the same card owned twice is two rows with two cost bases. ' +
    'The `copy:` uuid is what update_copy and remove_copy take; the `card:` uuid is the catalog card, for ' +
    'get_card_pricing and get_rainbow.\n\n' +
    '`cost_basis` is what the copy cost all-in (purchase plus grading, shipping and other logged costs); ' +
    'FMV is the current appraisal. The gap is paper gain, not money made: nothing is realised until a copy ' +
    "is sold. The summary embeds slab's glossary entries; use that wording, or call explain_metrics.",
  inputSchema: z.object({
    collector_uuid: collectorArg,
    ...cardFilterShape,
    ...paginationShape,
    status: z.array(z.string()).optional().describe('Copy status, any-of. `copy_statuses` in get_vocab lists them.'),
    graded: z.boolean().optional().describe('true = only professionally graded copies, false = only raw.'),
    grading_company: z.array(z.string()).optional().describe('Grading company, any-of. `grading_companies` in get_vocab lists them.'),
    favorite: z.boolean().optional().describe('true = only the copies the user starred as favorites.'),
    acquisition_type: z.array(z.string()).optional().describe('How it was acquired, any-of. `acquisition_types` in get_vocab lists them.'),
    acquired_after: z.string().optional().describe('ISO date (YYYY-MM-DD): copies acquired on or after it.'),
    acquired_before: z.string().optional().describe('ISO date (YYYY-MM-DD): copies acquired on or before it.'),
    storage_location: z.string().optional().describe('Storage location, substring match.'),
    facets: z
      .array(z.string())
      .optional()
      .describe('Per-value counts for these dimensions. `facet_dimensions.collection` in get_vocab lists them.'),
    sort: z.string().optional().describe('Sort key, "-" prefix for descending. `collection_sort_keys` in get_vocab is the grammar.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const { collector_uuid, limit = DEFAULT_LIMIT, offset = 0, ...rest } = input;
    const result = await ctx.client.request<CollectionResult>('POST', api`/collectors/${ctx.collector(collector_uuid)}/collection/search`, {
      body: { ...rest, limit, offset },
      read: true,
    });
    const items = result.items ?? [];
    const summary = result.summary
      ? ['', 'Financial summary across all matches:', ...Object.entries(result.summary).map(([k, v]) => `  ${k}: ${metric(k, v)}`)]
      : [];
    return text(
      pageHeader('copies', result.total, items.length, offset),
      '',
      ...items.map(copyLine),
      ...summary,
      ...glossaryLines(result.glossary as Record<string, MetricInfo> | undefined),
      ...facetLines(result.facets as Record<string, Array<{ value: string; count: number }>> | null | undefined),
    );
  },
});

function highlightLine(row: HighlightCard): string {
  return (
    '  ' +
    join(
      '  |  ',
      `copy:${row.uuid}`,
      `card:${row.card_uuid}`,
      players(row.subjects),
      row.set_name,
      join(' ', row.subset, `#${row.card_number}`),
      row.finish ?? 'base',
      run(row.print_run),
      row.grade_key,
      row.fair_market_value ? money(row.fair_market_value) : undefined,
      row.stale ? 'stale' : undefined,
    )
  );
}

export const getDashboard = defineTool({
  name: 'get_dashboard',
  title: 'Collection totals, highlights and value over time',
  description:
    "The headline numbers for the user's whole collection: how many cards, players, teams and sets, its " +
    'make-up (base, parallels, rookies, autos, numbered...), cost basis, current value, paper gain, and ' +
    'its most valuable, rarest and hardest-to-pull cards.\n\n' +
    'Optionally the value series. That series is AS-OF: each point values only the copies owned on that ' +
    'date, so it steps UP when the user buys a card. Differencing two points mixes purchases with price ' +
    'movement and is not a return; for how the collection\'s value moved, use `portfolio_change_7d`, which ' +
    'holds the cards constant.\n\n' +
    "Every figure has a definition in slab's glossary and the response embeds the ones it needs. Use that " +
    'wording, or call explain_metrics: `priced_coverage`, `portfolio_roi` and `portfolio_change_7d` each ' +
    'mean something narrower than their names suggest.',
  inputSchema: z.object({
    collector_uuid: collectorArg,
    include_history: z.boolean().optional().describe('Include the as-of value series. Default false.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const collector = ctx.collector(input.collector_uuid);
    const [dash, history] = await Promise.all([
      ctx.client.request<DashboardStats>('GET', api`/collectors/${collector}/dashboard`),
      input.include_history
        ? ctx.client.request<PortfolioHistory>('GET', api`/collectors/${collector}/portfolio/history`, { query: { interval: 'weekly' } })
        : undefined,
    ]);

    const lines = ['Collection:'];
    for (const [key, value] of Object.entries(dash)) {
      if (value === null || value === undefined || typeof value === 'object' || key === 'collector') continue;
      lines.push(`  ${key}: ${metric(key, value)}`);
    }
    if (dash.makeup?.length) lines.push('', 'Make-up:', ...dash.makeup.map((m) => `  ${m.label}: ${m.count}`));
    if (dash.top_sets?.length) lines.push('', 'Top sets (copies):', ...dash.top_sets.map((m) => `  ${m.label}: ${m.count}`));
    for (const [board, rows] of [['most_valuable', dash.most_valuable], ['rarest', dash.rarest], ['hardest_pulls', dash.hardest_pulls]] as const) {
      if (rows?.length) lines.push('', `${board}:`, ...rows.map(highlightLine));
    }
    lines.push(...glossaryLines(dash.glossary as Record<string, MetricInfo> | undefined));

    if (history) {
      const points = history.points ?? [];
      lines.push('', `Value, as of each date (${points.length} points; steps up on purchases, not a return series):`);
      lines.push(...points.map((p) => `  ${p.date}  ${money(p.portfolio_value)}  cost ${money(p.cost_basis)}  (${p.total_copies} copies, ${p.priced_copies} priced)`));
    }
    return text(...lines);
  },
});

export const getCollectionSets = defineTool({
  name: 'get_collection_sets',
  title: "The user's collection by set",
  description:
    "The user's collection grouped by product: for each set, how many copies they hold, how many distinct " +
    'printings, how many are priced, and their total value. Answers "which sets do I collect", "where is ' +
    'my value", and, with `set_slug` and a search_cards `owned: false` follow-up, "what am I missing".\n\n' +
    'Takes the same filters as search_collection (narrow to rookies, a player, a team...). Values are ' +
    'appraisals summed over priced copies; an unpriced copy adds nothing rather than zero. Call ' +
    'explain_metrics before explaining a total.',
  inputSchema: z.object({
    collector_uuid: collectorArg,
    ...cardFilterShape,
    ...paginationShape,
    group_sort: z.string().optional().describe('Order of the sets, e.g. "-total_value" or "-copy_count". Default: the API\'s.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const { collector_uuid, limit = DEFAULT_LIMIT, offset = 0, ...rest } = input;
    const result = await ctx.client.request<SetGroupResult>('POST', api`/collectors/${ctx.collector(collector_uuid)}/collection/sets`, {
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
          `set:${set.set_uuid}`,
          set.name,
          set.set_slug,
          plural(set.copy_count, 'copy', 'copies'),
          plural(set.card_count, 'printing'),
          set.priced_count != null ? `${set.priced_count} priced` : undefined,
          set.total_value ? `value ${money(set.total_value)}` : 'no value yet',
        ),
      ),
    );
  },
});

export const getTargets = defineTool({
  name: 'get_targets',
  title: "The user's want list",
  description:
    "The cards the user is hunting for (their targets, slab's want list): each printing, the grade they " +
    'want if they named one, its current value, and whether they already own a copy. A target stays on ' +
    'the list after it is bought, so "owned" rows are ones they found.\n\n' +
    'Use it for "what am I looking for", "what would my want list cost", or to check a card against the ' +
    'list. `card:` uuids go to get_card_pricing; add_target and remove_target change the list when writes ' +
    'are on. Values are appraisals: call explain_metrics before explaining one.',
  inputSchema: z.object({
    collector_uuid: collectorArg,
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const list = await ctx.client.request<TargetList>('GET', api`/collectors/${ctx.collector(input.collector_uuid)}/targets`);
    const items = list.items ?? [];
    return text(
      plural(list.total, 'target'),
      '',
      ...items.map((t) =>
        join(
          '  |  ',
          `target:${t.uuid}`,
          `card:${t.card_uuid}`,
          t.card ? join(' · ', players(t.card.subjects), t.card.set_name, join(' ', t.card.subset, `#${t.card.card_number}`), t.card.finish ?? 'base') : undefined,
          t.grade_key ? `wants ${t.grade_key}` : 'any grade',
          fmv(t.market) ?? 'no value yet',
          t.owned_quantity ? `owns ${t.owned_quantity}` : undefined,
          `added ${t.added_on}`,
        ),
      ),
    );
  },
});

export const collectionTools = [searchCollection, getDashboard, getCollectionSets, getTargets];
