/**
 * Chases: checklists people build and follow (slab's custom sets), from a player's rookie cards to
 * every Calder winner. The user's completion comes with each one.
 */

import { z } from 'zod';
import { api } from '../client.js';
import { join, pageHeader, plural, text } from '../format.js';
import type { CustomSetDetail, CustomSetOut, CustomSetSearchResult } from '../types.js';
import { uuid, optionalUuid } from './args.js';
import { paginationShape } from './filters.js';
import { players, run } from './lines.js';
import { READ_ONLY, defineTool } from './types.js';

function chaseLine(set: CustomSetOut): string {
  return join(
    '  |  ',
    `chase:${set.uuid}`,
    set.name,
    set.creator_name ? `by ${set.creator_name}` : undefined,
    set.set_type,
    set.card_count != null ? plural(set.card_count, 'card') : undefined,
    set.subscriber_count != null ? `${plural(set.subscriber_count, 'follower')}` : undefined,
    set.is_subscribed ? 'you follow it' : undefined,
  );
}

export const searchChases = defineTool({
  name: 'search_chases',
  title: 'Find chases (checklists collectors follow)',
  description:
    'Chases are checklists collectors build and follow on slab: a player\'s rookie cards, a team\'s numbered ' +
    'parallels, every Calder Trophy winner, a set\'s Young Guns. Search them by name, or by a card they ' +
    'contain, or leave everything empty for the most followed.\n\n' +
    'Each `chase:` uuid goes to get_chase, which lists its cards and how many the user owns.',
  inputSchema: z.object({
    q: z.string().optional().describe('Words in the chase\'s name.'),
    card_uuid: optionalUuid('Only chases containing this card, from search_cards.'),
    sort: z.string().optional().describe('subscribers (default), name, or newest; "-" prefix to reverse.'),
    ...paginationShape,
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const { limit = 15, offset = 0, ...rest } = input;
    const result = await ctx.client.request<CustomSetSearchResult>('POST', api`/custom-sets/search`, {
      body: { ...rest, sort: rest.sort ?? '-subscribers', collector_uuid: ctx.collector(), limit, offset },
      read: true,
    });
    const items = result.items ?? [];
    return text(pageHeader('chases', result.total, items.length, offset), '', ...items.map(chaseLine));
  },
});

export const getChase = defineTool({
  name: 'get_chase',
  title: "A chase's cards and the user's progress",
  description:
    "One chase: what it is, its cards in order, and which the user owns, with their completion. A slot can " +
    'be one exact printing or "any card of this player" (a rule the user fills with any matching card), ' +
    'which the line says.\n\n' +
    '`chase_uuid` comes from search_chases. Page through a long chase with limit and offset. `card:` uuids ' +
    'go to get_card_pricing and add_target.',
  inputSchema: z.object({
    chase_uuid: uuid('Chase UUID, from search_chases.'),
    ...paginationShape,
  }),
  annotations: READ_ONLY,
  mutates: false,
  async handler(input, ctx) {
    const limit = input.limit ?? 50;
    const offset = input.offset ?? 0;
    const chase = await ctx.client.request<CustomSetDetail>('GET', api`/custom-sets/${input.chase_uuid}`, {
      query: { collector_uuid: ctx.collector(), limit, offset },
    });
    const cards = chase.cards ?? [];
    const done = chase.completion;
    return text(
      chaseLine(chase),
      chase.description ?? undefined,
      done ? `You own ${done.owned_cards} of ${done.total_cards} (${done.completion_pct}%).` : undefined,
      '',
      pageHeader('slots', chase.card_count ?? undefined, cards.length, offset),
      ...cards.map((entry) => {
        const card = entry.card;
        return (
          '  ' +
          join(
            '  |  ',
            entry.owned ? 'OWNED' : 'missing',
            card ? `card:${card.uuid}` : undefined,
            card
              ? join(' · ', players(card.subjects), card.set_name, join(' ', card.subset, `#${card.card_number}`), card.finish ?? 'base', run(card.print_run))
              : `any card of ${join(', ', entry.subject ?? undefined, entry.subject_team ?? undefined, entry.subject_year ? `${entry.subject_year}` : undefined, entry.subject_attribute ?? undefined)}`,
            card && entry.match_mode !== 'exact' ? entry.match_mode.replace(/_/g, ' ') : undefined,
          )
        );
      }),
    );
  },
});

export const chaseTools = [searchChases, getChase];
