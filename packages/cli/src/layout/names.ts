/**
 * Names (AD §11.3 Names, §8.3 step 5): file names are the `operationId` and schema names in canonical encoding (the
 * encoding itself is `store/names.ts`); an operation without `operationId` gets one by the resource rule.
 */
import { MAX_NAME_BYTES, asciiFold, byteLength, decodeName, encodeName } from '../store/index.ts';

const YAML = '.yaml';

/** The file name of a name: canonical encoding plus `.yaml`. */
export function fileNameOf(name: string): string {
  return `${encodeName(name)}${YAML}`;
}

/** The name a file stands for (its decoded base name), or `undefined` for a non-YAML or malformed name. */
export function nameOfFile(path: string): string | undefined {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base.endsWith(YAML) && base.length > YAML.length ? decodeName(base.slice(0, -YAML.length)) : undefined;
}

/** The longest repository path (AD §11.3 TR-015): 259 minus the clone prefix length. */
export function pathBudget(clonePrefixLength: number): number {
  return 259 - clonePrefixLength;
}

/** Whether a name fits the byte budget of one path segment (TR-015). */
export function fitsNameBudget(name: string): boolean {
  return byteLength(encodeName(name)) + YAML.length <= MAX_NAME_BYTES;
}

/** Words of an identifier: split at non-alphanumerics and at lower-case → upper-case boundaries. */
export function words(text: string): string[] {
  return text
    .split(/[^A-Za-z0-9]+/)
    .flatMap((chunk) => chunk.split(/(?<=[a-z])(?=[A-Z])/))
    .filter((word) => word !== '');
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** PascalCase of an identifier's words (`core_symbol-id` → `CoreSymbolId`). */
export function pascalCase(text: string): string {
  return words(text).map(capitalize).join('');
}

const NOT_PLURAL = /(ss|us|is|ics|ous|news|status|alias|canvas|series|species)$/i;

/** The singular of a word: `symbols` → `symbol`, `policies` → `policy`, `addresses` → `address`, `status` kept. */
export function singularWord(word: string): string {
  if (NOT_PLURAL.test(word)) return word;
  if (/ies$/i.test(word) && word.length > 3) return `${word.slice(0, -3)}${word.slice(-3) === 'IES' ? 'Y' : 'y'}`;
  if (/(ch|sh|x|z|ss)es$/i.test(word)) return word.slice(0, -2);
  return /s$/i.test(word) ? word.slice(0, -1) : word;
}

const TEMPLATE = /^\{[^}]*\}$/;

function literalPart(segment: string, beforeTemplate: boolean): string {
  const parts = words(segment);
  const last = parts.at(-1);
  if (beforeTemplate && last !== undefined) parts[parts.length - 1] = singularWord(last);
  return parts.map(capitalize).join('');
}

/**
 * The resource rule (AD §8.3 step 5): the lower-case method plus the PascalCase of every literal segment, a segment
 * followed by a template made singular: `DELETE /api/v1/core/symbols/{symbol_id}` → `deleteApiV1CoreSymbol`.
 */
export function resourceOperationId(method: string, path: string): string {
  const segments = path.split('/').filter((segment) => segment !== '');
  const literal = segments.flatMap((segment, index) =>
    TEMPLATE.test(segment) ? [] : [literalPart(segment, TEMPLATE.test(segments[index + 1] ?? ''))],
  );
  return `${method.toLowerCase()}${literal.join('')}`;
}

export interface RouteRef {
  readonly method: string;
  readonly path: string;
}

function byParams(path: string): string {
  const params = path.split('/').filter((segment) => TEMPLATE.test(segment));
  return params.length === 0 ? '' : `By${params.map((segment) => pascalCase(segment.slice(1, -1))).join('And')}`;
}

export interface GeneratedIds {
  /** One id per route, in input order */
  readonly ids: readonly string[];
  /** Ids still shared (after ASCII case folding) by several routes: `init` asks for `--operation-id` */
  readonly duplicates: readonly string[];
}

function duplicatedFolds(ids: readonly string[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const id of ids) {
    const folded = asciiFold(id);
    if (seen.has(folded)) duplicated.add(folded);
    seen.add(folded);
  }
  return duplicated;
}

/** Generated ids for routes, collisions separated with `By<Param>` (AD §8.3 step 5). */
export function generateOperationIds(routes: readonly RouteRef[]): GeneratedIds {
  const base = routes.map((route) => ({ route, id: resourceOperationId(route.method, route.path) }));
  const colliding = duplicatedFolds(base.map(({ id }) => id));
  const ids = base.map(({ route, id }) => (colliding.has(asciiFold(id)) ? `${id}${byParams(route.path)}` : id));
  const remaining = duplicatedFolds(ids);
  const duplicates = [...new Set(ids.filter((id) => remaining.has(asciiFold(id))))];
  return { ids, duplicates };
}
