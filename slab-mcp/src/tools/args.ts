/**
 * Input pieces every tool shares, defined once.
 *
 * Ids are validated as UUIDs before a handler runs. The client already encodes each one as a single
 * path segment, so a malformed id can't reach another route; refusing it here as well gives the
 * model a clear "that isn't an id" instead of a 404 it might retry.
 */

import { z } from 'zod';

const guid = () => z.guid({ error: 'Must be a slab UUID — get one from the tool this field names.' });
const date = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be an ISO date, YYYY-MM-DD');

// `.describe()` goes on last: zod keeps a description on the schema it was set on, and
// `.optional()` makes a new one, so describe-then-optional loses it (the registry test checks).

/** A slab UUID. The description names the tool that produces it, so the model never invents one. */
export const uuid = (description: string) => guid().describe(description);
export const optionalUuid = (description: string) => guid().optional().describe(description);

/** An ISO date, YYYY-MM-DD. */
export const isoDate = (description: string) => date().describe(description);
export const optionalIsoDate = (description: string) => date().optional().describe(description);

/** The optional collector override on every collection tool. */
export const collectorArg = optionalUuid(
  'Collector UUID. Omit it: the server acts for the collector this API key belongs to. Only pass one for an account with several collectors.',
);

/** A price key's grade: RAW, or company-grade as the API spells it ("PSA-10", "BGS-9.5"). */
export const gradeKeyArg = z
  .string()
  .optional()
  .describe('One price key: "RAW", or company-grade as slab spells it, e.g. "PSA-10", "BGS-9.5". Omit for every grade with data. get_vocab lists the grades.');
