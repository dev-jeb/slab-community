/**
 * One entity on one line — the shapes several tools render.
 *
 * UUID first, labelled by kind (`card:`, `copy:`, `set:`, `chase:`), because it is the only field
 * the model must carry to the next call, and a copy uuid fed to a card tool is a 404.
 */

import { join, money, plural } from '../format.js';
import type { CardOut, FmvSummary } from '../types.js';

type Subject = string | { name?: string | null; team?: string | null };

/** Player names, "A + B". Responses carry either plain names or subject objects. */
export function players(subjects: readonly Subject[] | null | undefined): string | undefined {
  const names = (subjects ?? []).map((s) => (typeof s === 'string' ? s : s.name)).filter(Boolean);
  return names.length ? names.join(' + ') : undefined;
}

/** A headline value: "$447.00 RAW, 15 sales", flagged when thin or stale. */
export function fmv(market: Pick<FmvSummary, 'fair_market_value' | 'grade_key' | 'sample_size' | 'low_confidence' | 'stale'> | null | undefined): string | undefined {
  if (!market?.fair_market_value) return undefined;
  return join(
    ' ',
    `FMV ${money(market.fair_market_value)} ${market.grade_key}`,
    market.sample_size != null ? `(${plural(market.sample_size, 'sale')}${market.low_confidence ? ', thin' : ''}${market.stale ? ', stale' : ''})` : undefined,
  );
}

/** "/99", or "1/1". */
export function run(printRun: number | null | undefined): string | undefined {
  if (!printRun) return undefined;
  return printRun === 1 ? '1/1' : `/${printRun}`;
}

/** One catalog card. */
export function cardLine(card: CardOut): string {
  const teams = [...new Set((card.subjects ?? []).map((s) => s.team).filter(Boolean))].join(' / ');
  const attrs = (card.attributes ?? []).map((a) => a.name).filter(Boolean).join(', ');
  return join(
    '  |  ',
    `card:${card.uuid}`,
    card.set_name ?? card.season ?? undefined,
    card.subset,
    `#${card.card_number}`,
    players(card.subjects),
    teams || undefined,
    card.finish ?? 'base',
    run(card.print_run),
    attrs || undefined,
    card.printing_count && card.printing_count > 1 ? `${card.printing_count} printings in this slot` : undefined,
    fmv(card.market),
    card.owned_quantity ? `you own ${card.owned_quantity}` : undefined,
  );
}
