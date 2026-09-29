/**
 * Conflict classification (DD §6.14.4): each side's change `base → side` at the conflict's identity path is classified
 * with the compare classifier's keyword rules (`classifyKeywordChange`), per direction. The driver sees one file, so the
 * direction comes from the identity path inside an operation file (`responses` → response, `parameters`/`requestBody`
 * → request, flipped inside `callbacks`); for a schema file `runMerge` refines it with the use contexts that reach the
 * file. When the direction is unknown or mixed, the worst class over both directions is recorded.
 */
import { classifyKeywordChange, worstClass } from '../compare/classify.ts';
import type { ChangeClass } from '../compare/types.ts';
import type { UseClass } from '../graph/graph.ts';

export type Direction = 'request' | 'response';
type Side = 'base' | 'current' | 'incoming';

const unescape = (s: string) => s.replace(/~3/g, ']').replace(/~2/g, '[').replace(/~1/g, '/').replace(/~0/g, '~');

/** Last keyword of an identity path and whether the path addresses one element of that keyword's array. */
export function lastKeyword(identityPath: string): { keyword: string; element: boolean; segments: string[] } {
  const segments = identityPath.split('/').filter(Boolean);
  const last = segments.at(-1) ?? '';
  const b = last.indexOf('[');
  return { keyword: unescape(b >= 0 ? last.slice(0, b) : last), element: b >= 0 && last.endsWith(']'), segments: segments.map((s) => unescape(s.replace(/\[.*$/, ''))) };
}

/** Direction implied by an identity path inside an operation file; undefined when the path does not say. */
export function directionOfPath(identityPath: string): Direction[] | undefined {
  const { segments } = lastKeyword(identityPath);
  let dir: Direction | undefined;
  for (const s of segments) {
    if (s === 'responses' || s === 'headers') dir = 'response';
    else if (s === 'parameters' || s === 'requestBody') dir = dir ?? 'request';
  }
  if (!dir) return undefined;
  const inCallback = segments.includes('callbacks');
  // a callback request is produced by the server (response semantics); the callback's responses by the client
  if (inCallback) dir = dir === 'response' ? 'request' : 'response';
  return [dir];
}

/** Directions of a schema file from its use classes (`reach`): server-produced data has response semantics. */
export function directionsOfUses(uses: Iterable<string>): Direction[] {
  const out = new Set<Direction>();
  for (const u of uses) {
    const uc = u.slice(u.lastIndexOf(':') + 1) as UseClass;
    out.add(uc === 'success' || uc === 'error' || uc === 'callback-request' ? 'response' : 'request');
  }
  return [...out];
}

/** Per-side classification of a conflict. `dirs` empty or undefined = unknown (worst over both directions). */
export function classifyConflictSides(identityPath: string, values: Partial<Record<Side, unknown>>, nodeKind: string | undefined, dirs?: Direction[]): Record<'current' | 'incoming', ChangeClass> {
  if (nodeKind === 'text' || nodeKind === 'comment' || nodeKind === 'header' || identityPath.startsWith('#header') || identityPath.includes('#comment')) return { current: 'annotation', incoming: 'annotation' };
  const { keyword, element } = lastKeyword(identityPath);
  const ds: Direction[] = dirs && dirs.length ? dirs : ['request', 'response'];
  const one = (side: 'current' | 'incoming'): ChangeClass => {
    if (!(side in values) && !('base' in values)) return 'unclassified';
    return worstClass(ds.map((d) => classifyKeywordChange(keyword, values.base, values[side], d, element))) ?? 'unclassified';
  };
  return { current: one('current'), incoming: one('incoming') };
}
