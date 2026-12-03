/**
 * Derived content is never merged (AD §12.2 step 5): version keys, version fragments, `x-aspec-versions` entries and
 * history entries are written by apply from the migrations, so when both sides changed them differently the right
 * result is a fresh apply (`aspec rebase`), not a combination. Each is a unit decided whole: one side changed it →
 * taken; both made the same change → once; otherwise a conflict whose markers say to run `aspec rebase`. The
 * `base` commit of a migration file is derived the same way (AD §6.6: written by apply and rebase).
 */
import type { RootKind } from '../oas/index.ts';
import { HISTORY_KEY, VERSIONS_KEY, referenceVersion, stripVersionFragment } from '../revision/index.ts';
import { isString } from '../util/index.ts';
import type { Place, Triple } from './places.ts';

/** The note in the markers of a derived conflict. */
export const REBASE_NOTE = '(derived content: run aspec rebase)';

const UNITS: Readonly<Partial<Record<RootKind, ReadonlySet<string>>>> = {
  'schema-model': new Set([HISTORY_KEY]),
  'example-model': new Set([HISTORY_KEY]),
  endpoint: new Set([VERSIONS_KEY]),
  migration: new Set(['base']),
};

/** Whether the node at a place is a derived unit (merged whole, never inside). */
export function isDerivedUnit(place: Place): boolean {
  return place.depth === 1 && (UNITS[place.root]?.has(place.key) ?? false);
}

/** Whether three references differ only in their version fragments (a version clash, not an authored change). */
export function isVersionClash(triple: Triple): boolean {
  const refs = [triple.base, triple.current, triple.incoming].filter(isString);
  return (
    refs.length === 3 &&
    refs.every((ref) => referenceVersion(ref) !== undefined) &&
    new Set(refs.map(stripVersionFragment)).size === 1
  );
}
