/**
 * Element identity across versions of one array (AD §12.2 step 3): elements keep their identity; a removed and an
 * added element of a keyed array or a sequence that are similar enough (≥ 0.6) are one edited element, so the side's
 * element takes the base element's identity.
 */
import type { Context } from '../oas/index.ts';
import type { JsonArray } from '../util/index.ts';
import { elementIds } from './places.ts';
import { pairElements, type Pairing } from './similar.ts';

export interface RenameInput {
  /** Context of the array */
  readonly context: Context;
  /** Member name of the array */
  readonly key: string;
  readonly base: JsonArray;
  readonly side: JsonArray;
}

export interface Renamed {
  /** Identities of the side's elements, paired ones renamed to their base identity */
  readonly ids: readonly string[];
  readonly pairs: readonly Pairing[];
}

function isParameterList(context: Context): boolean {
  return context.kind === 'list' && context.of.kind === 'object' && context.of.type === 'Parameter';
}

/** Whether removed and added elements of an array may be paired: keyed arrays and protected sequences, not sets. */
function pairable(context: Context, key: string): boolean {
  return context.kind === 'sequence' || (context.kind === 'list' && key !== 'prefixItems');
}

/** The side's element identities, with paired elements renamed to the identity of their base element. */
export function renameToBase(input: RenameInput): Renamed {
  const sideIds = elementIds(input.context, input.key, input.side);
  if (!pairable(input.context, input.key)) return { ids: sideIds, pairs: [] };
  const pairs = pairElements({
    keyed: isParameterList(input.context),
    baseIds: elementIds(input.context, input.key, input.base),
    base: input.base,
    sideIds,
    side: input.side,
  });
  const renames = new Map(pairs.map((pair) => [pair.sideId, pair.baseId]));
  return { ids: sideIds.map((id) => renames.get(id) ?? id), pairs };
}
