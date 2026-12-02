/**
 * Pricing tools: what one printing is worth, its whole rainbow, and what grading it pays.
 *
 * These carry the load-bearing caveat of the slab data model in their descriptions rather than
 * leaving the caller to infer it: a value is a trailing-90-day median APPRAISAL, so the difference
 * between two of them is how the appraisal drifted, not what the market did. An agent that says
 * "this card is up 12% this month" from a snapshot difference has stated something false about
 * someone's money; the descriptions exist to stop exactly that.
 */

import { z } from 'zod';
import { api } from '../client.js';
import { glossaryLines, join, money, plural, text } from '../format.js';
import type { CardComps, CardMarket, CardOut, CardPriceHistory, CardSearchResult, CardSerials, GradingDesk, MetricInfo } from '../types.js';
import { gradeKeyArg, optionalIsoDate, uuid } from './args.js';
import { fmv, players, run } from './lines.js';
import { READ_ONLY, defineTool } from './types.js';

/** Signed dollars: "+$12.00", "-$3.10". The API's drift fields are dollar differences. */
function signedMoney(value: string | number | null | undefined): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return undefined;
  return `${n < 0 ? '-' : '+'}${money(Math.abs(n))}`;
}

/** "1:144 hobby box": a published pull rate, without the API's trailing zeros. */
function odds(oneIn: string | number, format: string): string {
  return `1:${Number(oneIn).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${format.replace(/_/g, ' ')}`;
}

/** The series starts half a year back unless asked: a whole history is mostly old, thin weeks. */
function sixMonthsAgo(): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - 6);
  return d.toISOString().slice(0, 10);
}

/** "sells weekly", from the API's liquidity label. */
function liquidity(label: string | undefined): string | undefined {
  return label ? label.replace(/_/g, ' ') : undefined;
}

/** The printing a response describes: "Ivan Demidov · 2025-26 Upper Deck Series 1 · Young Guns #205 · Outburst". */
function identity(r: { subjects?: string[] | null; set_name?: string | null; subset?: string | null; card_number?: string | null; finish?: string | null }): string {
  return join(' · ', players(r.subjects), r.set_name, join(' ', r.subset, r.card_number ? `#${r.card_number}` : undefined), r.finish ?? 'base');
}

export const getCardPricing = defineTool({
  name: 'get_card_pricing',
  title: 'Pricing for one card',
  description:
    'What one printing is worth, and the individual sales behind that number. `card_uuid` comes from ' +
    'search_cards (a `card:` uuid).\n\n' +
    'Returns a fair market value per grade (RAW and each graded key, priced separately), each with how ' +
    'many sales it rests on, its low-high range, and how often that grade sells; then the recent sales ' +
    'themselves; optionally the value series and, for a numbered card, which serial numbers have surfaced.\n\n' +
    'READ THIS BEFORE QUOTING A CHANGE. A fair market value is a median of the trailing 90 days of sales, ' +
    'recomputed daily, so "appraisal drift 30d" is how the APPRAISAL moved: smooth, lagged, a 90-day ' +
    "memory. It is not the market's move over 30 days. If the user asks what happened in a window, count " +
    'the recent sales in that window instead.\n\n' +
    'A value marked "thin" rests on too few sales to call; say so rather than quoting it flat. The ' +
    "response embeds slab's glossary entries; for anything else call explain_metrics, and use slab's " +
    'wording rather than your own.',
  inputSchema: z.object({
    card_uuid: uuid('Card UUID, from search_cards.'),
    grade_key: gradeKeyArg,
    include_comps: z.boolean().optional().describe('Include the individual recent sales. Default true: they are the evidence behind the value.'),
    comps_limit: z.number().int().min(1).max(100).optional().describe('How many recent sales to return. Default 15.'),
    include_history: z.boolean().optional().describe('Include the value series for one grade (grade_key, default RAW). Default false; it is the largest part of the response.'),
    history_interval: z.enum(['daily', 'weekly', 'monthly']).optional().describe('Spacing of the series. Default weekly.'),
    history_start: optionalIsoDate('Start of the series (YYYY-MM-DD). Default: six months back.'),
    history_end: optionalIsoDate('End of the series (YYYY-MM-DD).'),
    include_serials: z.boolean().optional().describe('For a numbered card: which serial numbers have surfaced in sales and collections. Default false.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const { card_uuid } = input;
    const includeComps = input.include_comps ?? true;

    const [market, comps, history, serials] = await Promise.all([
      ctx.client.request<CardMarket>('GET', api`/cards/${card_uuid}/market`),
      includeComps
        ? ctx.client.request<CardComps>('GET', api`/cards/${card_uuid}/comps`, {
            query: { limit: input.comps_limit ?? 15, grade_key: input.grade_key },
          })
        : undefined,
      input.include_history
        ? ctx.client.request<CardPriceHistory>('GET', api`/cards/${card_uuid}/price-history`, {
            query: {
              grade_key: input.grade_key ?? 'RAW',
              start: input.history_start ?? sixMonthsAgo(),
              end: input.history_end,
              interval: input.history_interval ?? 'weekly',
            },
          })
        : undefined,
      input.include_serials ? ctx.client.request<CardSerials>('GET', api`/cards/${card_uuid}/serials`) : undefined,
    ]);

    const lines: string[] = [identity(market), ''];
    // RAW first, then the grades that sell most: the order a collector reads them in.
    const points = (market.price_points ?? [])
      .filter((p) => !input.grade_key || p.grade_key === input.grade_key)
      .sort((a, b) => Number(b.grade_key === 'RAW') - Number(a.grade_key === 'RAW') || b.sample_size - a.sample_size);
    lines.push(`Fair market value by grade (trailing-90-day median of sales${market.as_of_date ? `, as of ${market.as_of_date}` : ''}):`);
    if (!points.length) lines.push(`  (no priced sales${input.grade_key ? ` at ${input.grade_key}` : ''} yet)`);
    for (const p of points) {
      lines.push(
        '  ' +
          join(
            '  |  ',
            p.grade_key,
            money(p.price_median),
            p.price_low && p.price_high ? `range ${money(p.price_low)}-${money(p.price_high)}` : undefined,
            `${plural(p.sample_size, 'sale')}${p.low_confidence ? ' (thin)' : ''}`,
            p.stale ? `stale, last appraised ${p.as_of_date}` : undefined,
            liquidity(p.liquidity?.label),
            signedMoney(p.price_change_30d) ? `appraisal drift 30d ${signedMoney(p.price_change_30d)}` : undefined,
          ),
      );
    }
    lines.push(...glossaryLines(market.glossary as Record<string, MetricInfo> | undefined));

    if (comps) {
      const rows = comps.comps ?? [];
      lines.push('', `Recent sales (${rows.length} of ${comps.total}) — the actual transactions; count these for "what happened in a window":`);
      lines.push(
        ...rows.map(
          (c) =>
            '  ' +
            join('  |  ', c.sold_date ?? 'date unknown', money(c.sale_price), c.grade_key ?? 'RAW',
              c.grade_unconfirmed ? 'grade unconfirmed' : undefined, c.sale_type, c.serial_number ? `#${c.serial_number}` : undefined),
        ),
      );
      if (!rows.length) lines.push('  (none)');
      if (comps.plan_limit != null) lines.push(`  (this API key's plan shows ${comps.plan_limit} individual sales)`);
    }

    if (history) {
      const series = history.points ?? [];
      lines.push('', `Value series, ${history.grade_key} (${series.length} points, ${history.interval ?? 'weekly'}; an appraisal, not a ticker):`);
      lines.push(...series.map((p) => `  ${p.date}  ${money(p.price_median)}${p.sample_size != null ? `  (${plural(p.sample_size, 'sale')})` : ''}`));
      if (history.plan_history_start) lines.push(`  (this API key's plan sees history from ${history.plan_history_start})`);
    }

    if (serials && !serials.print_run) {
      lines.push('', 'Serials: this printing is not serial-numbered.');
    } else if (serials) {
      const seen = serials.serials ?? [];
      lines.push(
        '',
        `Serials surfaced: ${serials.serials_seen} of ${serials.print_run}${serials.coverage_pct != null ? ` (${serials.coverage_pct}%)` : ''}:`,
        ...seen.map((s) => '  ' + join('  |  ', `#${s.serial_number}`, s.sales?.length ? `${plural(s.sales.length, 'sale')} (last ${money(s.sales[0]?.sale_price)})` : undefined,
          s.held ? `held in ${s.held} collection${s.held > 1 ? 's' : ''}` : undefined, s.last_seen ? `last seen ${s.last_seen}` : undefined)),
      );
      lines.push(...glossaryLines(serials.glossary as Record<string, MetricInfo> | undefined));
    }

    return text(...lines);
  },
});

export const getRainbow = defineTool({
  name: 'get_rainbow',
  title: "Every printing of a card (its rainbow)",
  description:
    "A card's whole rainbow: the base printing and every parallel of the same slot, each with its finish, " +
    "print run, pack odds where known, headline value, and how many the user owns. slab catalogs cards " +
    'down to the exact parallel, so this is how to answer "which parallels exist", "how rare is the gold", ' +
    'or "what is the cheapest numbered version".\n\n' +
    'Pass any `card:` uuid in the slot (base or parallel) from search_cards. Each row\'s uuid is that ' +
    'printing, for get_card_pricing or add_copy. Values are appraisals; call explain_metrics before ' +
    'explaining one.',
  inputSchema: z.object({
    card_uuid: uuid('Any printing in the slot, from search_cards.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const printings = await ctx.client.request<CardOut[]>('GET', api`/cards/${input.card_uuid}/parallels`);
    const first = printings[0];
    // The rainbow route carries odds and runs but no values; one catalog search over the same slot
    // (set, subset, number) prices every printing at once, as the site's card page does.
    const values = new Map<string, CardOut['market']>();
    if (first?.set_slug) {
      const priced = await ctx.client.request<CardSearchResult>('POST', api`/cards/search`, {
        body: { set_slug: [first.set_slug], subset: first.subset ? [first.subset] : undefined, card_number: first.card_number, include_market: true, limit: 200 },
        read: true,
      });
      for (const card of priced.items ?? []) values.set(card.uuid, card.market);
    }
    return text(
      first ? join(' · ', players(first.subjects), first.set_name, join(' ', first.subset, `#${first.card_number}`)) : 'No printings found.',
      `${printings.length} printings:`,
      ...printings.map(
        (card) =>
          '  ' +
          join(
            '  |  ',
            `card:${card.uuid}`,
            card.finish ?? 'base',
            run(card.print_run),
            (card.pack_odds ?? []).length
              ? (card.pack_odds ?? []).map((o) => odds(o.one_in, o.format)).join(', ')
              : card.odds ? `odds ${card.odds}` : undefined,
            (card.attributes ?? []).map((a) => a.name).join(', ') || undefined,
            fmv(values.get(card.uuid) ?? card.market) ?? 'no value yet',
            card.owned_quantity ? `you own ${card.owned_quantity}` : undefined,
          ),
      ),
    );
  },
});

export const getGradingDesk = defineTool({
  name: 'get_grading_desk',
  title: 'What a card sells for at each grade',
  description:
    'Whether grading a raw card pays: its raw value beside what it sells for at each grade, for every ' +
    'grading company with sales, and where the chosen company\'s prices sit against raw ("break even").\n\n' +
    'A lane marked "estimate" has no sales at that grade: its value is estimated from similar cards, not ' +
    'sold, and must be presented that way. Grading costs money and nobody knows the grade a card will get, ' +
    'so give the user the numbers by grade rather than a verdict. The response embeds slab\'s glossary ' +
    'entries (break even, estimates); use that wording, or call explain_metrics.\n\n' +
    '`card_uuid` comes from search_cards.',
  inputSchema: z.object({
    card_uuid: uuid('Card UUID, from search_cards.'),
    company: z.string().optional().describe('Grading company the break-even reads, e.g. "PSA" (default). `grading_companies` in get_vocab lists them.'),
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const desk = await ctx.client.request<GradingDesk>('GET', api`/cards/${input.card_uuid}/grading-desk`, {
      query: { company: input.company },
    });
    return text(
      identity(desk),
      '',
      `Raw: ${fmv(desk.raw) ?? 'no raw value yet'}`,
      `Break even (${desk.grading_company}): ${desk.break_even.replace(/_/g, ' ')}`,
      '',
      'By grade:',
      ...(desk.lanes ?? []).map(
        (lane) =>
          '  ' +
          join(
            '  |  ',
            lane.grade_key,
            money(lane.fair_market_value),
            lane.estimate ? 'ESTIMATE from similar cards, no sales at this grade' : `${plural(lane.sample_size, 'sale')}${lane.low_confidence ? ' (thin)' : ''}`,
            liquidity(lane.liquidity?.label),
          ),
      ),
      ...glossaryLines(desk.glossary as Record<string, MetricInfo> | undefined),
    );
  },
});

export const pricingTools = [getCardPricing, getRainbow, getGradingDesk];
