import { sha256 } from '../util/canon.ts';
import { encodeName } from './encode.ts';

/** Naming policy (HLD §3.4). Part of the split profile. */
export const SPLIT_PROFILE = 1;
export const MAX_GENERATED_NAME = 64;

export interface NameResult { name: string; words: string[]; shortened?: { full: string; hash: string } }

/** Split into words at non-alphanumerics and lower→upper boundaries. */
export function words(s: string): string[] {
  const out: string[] = [];
  for (const chunk of s.split(/[^A-Za-z0-9]+/)) {
    if (!chunk) continue;
    let cur = '';
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i]!;
      const prev = chunk[i - 1];
      if (cur && prev && /[a-z]/.test(prev) && /[A-Z]/.test(c)) { out.push(cur); cur = ''; }
      cur += c;
    }
    if (cur) out.push(cur);
  }
  return out;
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export function hasNonAscii(s: string): boolean {
  return /[^\x00-\x7F]/.test(s);
}

/** `<Op>`: PascalCase of an operationId. */
export function pascal(operationId: string): string {
  if (hasNonAscii(operationId)) throw new Error(`non-ASCII operationId needs an explicit split.names entry: ${operationId}`);
  const w = words(operationId).map(cap).join('');
  return /^[0-9]/.test(w) ? 'Op' + w : w;
}

/** `<PathPascal>`-derived operationId for operations without one. */
export function pathOperationId(method: string, path: string): string {
  const segs = path.split('/').slice(1);
  const parts = segs.map((s) => {
    if (s === '') return 'Slash';
    const m = /^\{(.+)\}$/.exec(s);
    if (m) return 'By' + pascalLoose(m[1]!);
    return pascalLoose(s);
  });
  return method.toLowerCase() + parts.join('');
}

function pascalLoose(s: string): string {
  return words(s).map(cap).join('');
}

/** Status suffix for response names: 404, 4XX, Default. */
function statusSuffix(status: string): string {
  return status === 'default' ? 'Default' : status;
}

export type SchemaRole =
  | { role: 'request'; media?: string }
  | { role: 'success' }
  | { role: 'response'; status: string }
  | { role: 'property'; owner: string; property: string }
  | { role: 'item'; owner: string }
  | { role: 'copy'; original: string };

export function schemaName(op: string, r: SchemaRole): NameResult {
  let w: string[];
  switch (r.role) {
    case 'request': w = [op, 'Request', ...(r.media ? [pascalLoose(r.media)] : [])]; break;
    case 'success': w = [op, 'Response']; break;
    case 'response': w = [op, 'Response' + statusSuffix(r.status)]; break;
    case 'property': w = [r.owner, pascalLoose(r.property)]; break;
    case 'item': w = [r.owner, 'Item']; break;
    case 'copy': w = r.original.startsWith(op) ? [r.original] : [op, r.original]; break;
  }
  return shorten(w);
}

/** Shortening rule (HLD §3.4, decision 41). words[0] is the first word group. */
export function shorten(wordGroups: string[]): NameResult {
  const full = wordGroups.join('');
  if (full.length <= MAX_GENERATED_NAME) return { name: full, words: wordGroups };
  const hash = sha256(full).slice(0, 6);
  // A3 fix (found on the Stripe corpus): a first word group longer than 57 characters left no room for the hash, the
  // final slice cut it off and distinct names collided. The first group is truncated so `H<hash>` always survives.
  const room = MAX_GENERATED_NAME - 7;
  const head = (wordGroups[0]!.length > room ? wordGroups[0]!.slice(0, room) : wordGroups[0]!) + 'H' + hash;
  // split the remaining groups into PascalCase words
  const tail = wordGroups.slice(1).flatMap((g) => g.match(/[A-Z0-9][a-z0-9]*|[a-z0-9]+/g) ?? [g]);
  const kept: string[] = [];
  for (let i = tail.length - 1; i >= 0; i--) {
    if (head.length + kept.join('').length + tail[i]!.length > MAX_GENERATED_NAME) break;
    kept.unshift(tail[i]!);
  }
  const name = (head + kept.join('')).slice(0, MAX_GENERATED_NAME);
  return { name, words: [wordGroups[0]!, 'H' + hash, ...kept], shortened: { full, hash } };
}

/** Example file name `<slot>.<media>.<name>.yaml` (HLD §3.4). `taken` is the set of fold keys already used in the folder. */
export function exampleFileName(slot: string, media: string, name: string, taken: Set<string>): string {
  const m = media.toLowerCase().split(';')[0]!.trim().replace(/[^a-z0-9-]/g, '-');
  const parts = [slot, m, name].map((p) => encodeName(p, 'examplePart'));
  // E-03 fix: shortening worked on one word group, so a long name was cut at 64 characters and lost its hash
  // (two long names with a common 64-character prefix collided). The slot is the first word group; the tail is
  // made of `.`/`-`-delimited tokens, kept whole so the parts stay readable.
  let base = shortenExampleBase(parts[0]!, ('.' + parts.slice(1).join('.')).split(/(?=[.-])/));
  let candidate = `${base}.yaml`;
  let n = 2;
  while (taken.has(candidate.toLowerCase())) candidate = `${base}-${n++}.yaml`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** Shortening for example file names: first group, `H` + 6 hex of the full name, then whole trailing tokens. */
export function shortenExampleBase(first: string, tokens: string[]): string {
  const full = first + tokens.join('');
  if (full.length <= MAX_GENERATED_NAME) return full;
  const head = first + 'H' + sha256(full).slice(0, 6);
  let tail = '';
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (head.length + tokens[i]!.length + tail.length > MAX_GENERATED_NAME) break;
    tail = tokens[i]! + tail;
  }
  return head + tail;
}

// ---- resource rule for generated operationIds (HLD 1.10, decision 50) ----

/** Words that end in `s` but are not plurals (never singularized). Extend with `split.singular` overrides. */
const NOT_PLURAL = /(ss|us|is|ics|ous|news|status|alias|canvas|series|species)$/i;

/** Singular of a literal path segment's last word: `symbols` → `symbol`, `policies` → `policy`, `addresses` → `address`. */
export function singularWord(w: string): string {
  if (NOT_PLURAL.test(w)) return w;
  if (/ies$/i.test(w) && w.length > 3) return w.slice(0, -3) + (w.slice(-3) === 'IES' ? 'Y' : 'y');
  if (/(ch|sh|x|z|sses)es$/i.test(w)) return w.slice(0, -2);
  if (/s$/i.test(w)) return w.slice(0, -1);
  return w;
}

const isTemplate = (s: string) => /^\{[^}]*\}$/.test(s);

/**
 * `<method>` + PascalCase of every literal path segment; template segments are dropped, and a literal segment that is
 * followed by a template segment is singularized (its last word): `DELETE /api/v1/core/symbols/{symbol_id}` →
 * `deleteApiV1CoreSymbol`. Collisions are resolved by `resolveResourceCollisions`.
 */
export function resourceOperationId(method: string, path: string): string {
  const segs = path.split('/').filter((s) => s !== '');
  const parts: string[] = [];
  segs.forEach((s, i) => {
    if (isTemplate(s)) return;
    const next = segs[i + 1];
    const ws = words(s);
    if (next !== undefined && isTemplate(next) && ws.length) ws[ws.length - 1] = singularWord(ws[ws.length - 1]!);
    parts.push(ws.map(cap).join(''));
  });
  return method.toLowerCase() + parts.join('');
}

/**
 * Resolve duplicate generated ids: among the operations that share an id, each one whose path has template segments
 * gets `By` + PascalCase of its template names (`putApiV1ProfilesRouting` for `/profiles/routing` and
 * `putApiV1ProfilesRoutingById` for `/profiles/routing/{id}`). Remaining duplicates are left for OA-002.
 */
export function resolveResourceCollisions(items: { method: string; path: string; id: string }[]): Map<number, string> {
  const byId = new Map<string, number[]>();
  items.forEach((it, i) => byId.set(it.id, [...(byId.get(it.id) ?? []), i]));
  const out = new Map<number, string>();
  for (const [, idx] of byId) {
    if (idx.length < 2) continue;
    for (const i of idx) {
      const params = items[i]!.path.split('/').filter(isTemplate).map((s) => pascalLoose(s.slice(1, -1)));
      if (params.length) out.set(i, `${items[i]!.id}By${params.join('And')}`);
    }
  }
  return out;
}
