/**
 * The slab wire types this server reads, by name.
 *
 * Every one is an alias into `generated/api.ts`, which `npm run api:sync` generates from the live
 * API's OpenAPI spec. Nothing here is hand-written: in 2026-11 the API renamed `prices` to
 * `price_points` and a set's top cards from `items` to `cards`, the hand-written types this file
 * used to hold kept compiling, and three tools printed dashes for months. Now a renamed field fails
 * `npm run typecheck`.
 */

import type { components } from './generated/api.js';

type Schemas = components['schemas'];

export type CardOut = Schemas['CardOut'];
export type CardSearchResult = Schemas['CardSearchResult'];
export type SetOut = Schemas['SetOut'];
export type SetSearchResult = Schemas['SetSearchResult'];
export type SealedProductOut = Schemas['SealedProductOut'];
export type SealedMarket = Schemas['SealedMarket'];
export type SealedPriceHistory = Schemas['SealedPriceHistory'];
export type SetTopCards = Schemas['SetTopCards'];
export type CardMarket = Schemas['CardMarket'];
export type CardComps = Schemas['CardComps'];
export type CardPriceHistory = Schemas['CardPriceHistory'];
export type CardSerials = Schemas['CardSerials'];
export type GradingDesk = Schemas['GradingDesk'];
export type FmvSummary = Schemas['FmvSummary'];
export type CardCopyOut = Schemas['CardCopyOut'];
export type CollectionResult = Schemas['CollectionResult'];
export type SetGroupResult = Schemas['SetGroupResult'];
export type DashboardStats = Schemas['DashboardStats'];
export type HighlightCard = Schemas['HighlightCard'];
export type PortfolioHistory = Schemas['PortfolioHistory'];
export type TargetList = Schemas['TargetList'];
export type TargetOut = Schemas['TargetOut'];
export type CommunityBoard = Schemas['CommunityBoard'];
export type CardOfTheDay = Schemas['CardOfTheDay'];
export type CommunityFavorite = Schemas['CommunityFavorite'];
export type CommunityMostWanted = Schemas['CommunityMostWanted'];
export type MarketReadingSeries = Schemas['MarketReadingSeries'];
export type CustomSetOut = Schemas['CustomSetOut'];
export type CustomSetSearchResult = Schemas['CustomSetSearchResult'];
export type CustomSetDetail = Schemas['CustomSetDetail'];
export type VocabOut = Schemas['VocabOut'];
export type BreakOut = Schemas['BreakOut'];
export type LotOut = Schemas['LotOut'];

/** A glossary entry as the API embeds it beside the numbers it defines. */
export interface MetricInfo {
  label?: string;
  summary?: string;
  detail?: string;
}
