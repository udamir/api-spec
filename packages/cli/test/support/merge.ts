/**
 * Merge fixtures: canonical model-file and endpoint texts, and `takeSide`, which resolves every conflict-marker region
 * of a text to one side the way `git checkout --ours/--theirs` would (used to prove each side of the markers is valid).
 */
import { order } from '../../src/normalize/index.ts';
import type { Json, JsonObject } from '../../src/util/index.ts';
import { serializeYaml } from '../../src/yaml/index.ts';

export type MarkerSide = 'current' | 'base' | 'incoming';
type State = MarkerSide | 'out';

const CLOSERS: readonly (readonly [RegExp, State])[] = [
  [/^\|{7,}( |$)/, 'base'],
  [/^={7,}$/, 'incoming'],
  [/^>{7,}( |$)/, 'out'],
];

function transition(state: State, line: string): State | undefined {
  if (state === 'out') return /^<{7,}( |$)/.test(line) ? 'current' : undefined;
  return CLOSERS.find(([pattern]) => pattern.test(line))?.[1];
}

/** The text with every marker region resolved to one side. */
export function takeSide(text: string, side: MarkerSide): string {
  const out: string[] = [];
  let state: State = 'out';
  for (const line of text.split('\n')) {
    const next = transition(state, line);
    if (next !== undefined) state = next;
    else if (state === 'out' || state === side) out.push(line);
  }
  return out.join('\n');
}

/** A canonical model file (header, one version key, a BASELINE history) around some content. */
export function modelText(
  content: Json,
  version = 'v1.0',
  history: JsonObject = { 'v1.0': { tag: 'BASELINE' } },
): string {
  return serializeYaml(order({ [version]: content, migrations: history }, 'schema-model'), { header: true });
}

/** A canonical endpoint file. */
export function endpointText(value: JsonObject, route = 'GET /orders'): string {
  return serializeYaml(order({ 'x-aspec-endpoint': route, ...value }, 'endpoint'), { header: true });
}
