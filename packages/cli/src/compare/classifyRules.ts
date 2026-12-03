/**
 * The classification rules (AD §7.1, §16.3): the table, the direction helpers and the rules for one keyword value.
 *
 * Rules are ported from api-smart-diff (OpenAPI 3.x rule set) through the POC classifier (`src/compare/classify.ts`,
 * E-11) and cross-checked against api-smart-diff 2.0.2: a `pattern` or `format` replace is breaking in both directions;
 * api-smart-diff's `risky` (an optional request property removed, an enum value added to a response) counts as
 * breaking and its `deprecated` as an annotation, because aspec has three classes. A rule is stated for data the server
 * reads (`in`: request bodies, parameters); for data it writes (`out`: responses, response headers) a tightening and a
 * loosening swap their class. Callbacks swap the sides again. A keyword no row names is a constraint: adding it
 * tightens, removing it loosens, replacing it is breaking.
 */
import type { Json } from '../util/index.ts';
import type { ChangeAction, ChangeClass, Position } from './classifyTypes.ts';

export const BREAKING: ChangeClass = 'breaking';
export const NON_BREAKING: ChangeClass = 'non-breaking';
export const ANNOTATION: ChangeClass = 'annotation';

/** `in`: the server reads the data (clients write it); `out`: the server writes it (clients read it). */
export type Side = 'in' | 'out';

/** The class of a change that accepts fewer values. */
export function tighten(side: Side): ChangeClass {
  return side === 'in' ? BREAKING : NON_BREAKING;
}

/** The class of a change that accepts more values. */
export function loosen(side: Side): ChangeClass {
  return side === 'in' ? NON_BREAKING : BREAKING;
}

export function invertSide(side: Side): Side {
  return side === 'in' ? 'out' : 'in';
}

/** The side of a position; inside a callback the sides swap. */
export function sideOf(position: Position, callback = false): Side {
  const side: Side = position === 'request' || position === 'parameter' ? 'in' : 'out';
  return callback ? invertSide(side) : side;
}

const SEVERITY: readonly ChangeClass[] = [BREAKING, NON_BREAKING, ANNOTATION];

/** The worst class of a set (breaking > non-breaking > annotation), `undefined` for none. */
export function worstClass(classes: Iterable<ChangeClass>): ChangeClass | undefined {
  const present = new Set(classes);
  return SEVERITY.find((item) => present.has(item));
}

/** One row of the classification table (`in` side; `out` gives the class for data the server writes). */
export interface ClassificationRow {
  readonly rule: string;
  readonly area: string;
  readonly add: string;
  readonly remove: string;
  readonly replace: string;
  readonly out: string;
  readonly source: string;
}

const B = 'breaking';
const N = 'non-breaking';
const A = 'annotation';
const INVERTED = 'inverted';
const SAME = 'same';

/** The classification table: every rule id a `ClassifiedChange` carries. */
export const CLASSIFICATION_TABLE: readonly ClassificationRow[] = [
  { rule: 'operation', area: 'operation', add: N, remove: B, replace: '-', out: SAME, source: 'asd paths' },
  {
    rule: 'parameter',
    area: 'parameter',
    add: 'B if required without schema default, else N',
    remove: B,
    replace: 'per field',
    out: SAME,
    source: 'asd parameters',
  },
  {
    rule: 'parameter-required',
    area: 'parameter.required',
    add: B,
    remove: N,
    replace: 'B if it becomes true without schema default',
    out: 'B if it stops being true, else N',
    source: 'asd',
  },
  {
    rule: 'path-parameter-name',
    area: 'path parameter name',
    add: '-',
    remove: '-',
    replace: N,
    out: SAME,
    source: 'asd',
  },
  {
    rule: 'parameter-style',
    area: 'parameter.style, explode (header too)',
    add: 'A when the effective value stays (style: form for query/cookie, else simple; explode: style is form), else B',
    remove: 'A when the effective value stays, else B',
    replace: 'A when the effective value stays, else B',
    out: SAME,
    source: 'asd',
  },
  { rule: 'request-body', area: 'requestBody', add: N, remove: B, replace: 'per field', out: SAME, source: 'asd' },
  {
    rule: 'body-required',
    area: 'requestBody.required, header.required',
    add: B,
    remove: N,
    replace: 'B if it becomes true',
    out: 'B if it stops being true, else N',
    source: 'asd',
  },
  { rule: 'media-type', area: 'media type', add: N, remove: B, replace: 'per field', out: SAME, source: 'asd' },
  { rule: 'encoding', area: 'media type encoding', add: B, remove: N, replace: B, out: SAME, source: 'POC' },
  { rule: 'response', area: 'response status', add: N, remove: B, replace: 'per field', out: SAME, source: 'asd' },
  {
    rule: 'response-header',
    area: 'response header',
    add: N,
    remove: B,
    replace: 'per field',
    out: SAME,
    source: 'asd',
  },
  {
    rule: 'security',
    area: 'effective security requirements',
    add: 'N (alternative added); B when it takes anonymous access away (none or `{}` before, neither after)',
    remove: 'B unless anonymous access remains or an added alternative needs less',
    replace: '-',
    out: SAME,
    source: 'asd, simplified to alternative sets',
  },
  {
    rule: 'security-scheme',
    area: 'security scheme definition',
    add: N,
    remove: B,
    replace: 'B (description: A)',
    out: SAME,
    source: 'asd',
  },
  { rule: 'operation-id', area: 'operationId', add: B, remove: B, replace: B, out: SAME, source: 'generated clients' },
  {
    rule: 'annotation',
    area: 'summary, description, title, tags, externalDocs, servers, info, examples, example, $comment, xml, x-*',
    add: A,
    remove: A,
    replace: A,
    out: SAME,
    source: 'asd annotation',
  },
  { rule: 'deprecated', area: 'deprecated', add: A, remove: A, replace: A, out: SAME, source: 'asd deprecated' },
  {
    rule: 'reference-move',
    area: '$ref to the same file at another version',
    add: '-',
    remove: '-',
    replace: A,
    out: SAME,
    source: 'AD §7.1',
  },
  { rule: 'reference', area: '$ref to another file', add: B, remove: N, replace: B, out: INVERTED, source: 'AD §7.1' },
  { rule: 'type-member', area: 'type member', add: N, remove: B, replace: '-', out: INVERTED, source: 'asd' },
  {
    rule: 'type-keyword',
    area: 'type keyword',
    add: B,
    remove: N,
    replace: 'per member',
    out: INVERTED,
    source: 'asd',
  },
  { rule: 'enum-value', area: 'enum value', add: N, remove: B, replace: '-', out: INVERTED, source: 'asd' },
  { rule: 'enum-keyword', area: 'enum keyword', add: B, remove: N, replace: 'per value', out: INVERTED, source: 'asd' },
  { rule: 'enum-order', area: 'enum order', add: '-', remove: '-', replace: A, out: SAME, source: 'POC' },
  { rule: 'const', area: 'const', add: B, remove: N, replace: B, out: 'add N, remove B, replace B', source: 'asd' },
  {
    rule: 'required',
    area: 'required name',
    add: 'B unless the property has a default',
    remove: N,
    replace: '-',
    out: 'add N, remove B',
    source: 'asd',
  },
  {
    rule: 'property',
    area: 'properties name (readOnly properties are not part of requests, writeOnly ones not of responses)',
    add: 'B if required without default, else N',
    remove: 'B (asd: risky)',
    replace: 'recurse',
    out: 'add N, remove B (AD §7.1 removed or renamed field, as property-exclusion)',
    source: 'asd',
  },
  {
    rule: 'property-exclusion',
    area: 'property excluded with false',
    add: 'B if the other side declares the property, else N',
    remove: N,
    replace: 'B when a declared property becomes false, N when false becomes a schema',
    out: SAME,
    source: 'AD §7.1 (removed field), asd 2.0.2',
  },
  { rule: 'properties-order', area: 'properties order', add: '-', remove: '-', replace: A, out: SAME, source: 'POC' },
  {
    rule: 'max-bound',
    area: 'maximum, exclusiveMaximum, maxLength, maxItems, maxProperties, maxContains',
    add: B,
    remove: N,
    replace: 'B if decreased, else N',
    out: INVERTED,
    source: 'asd',
  },
  {
    rule: 'min-bound',
    area: 'minimum, exclusiveMinimum, minLength, minItems, minProperties, minContains',
    add: B,
    remove: N,
    replace: 'B if increased, else N',
    out: INVERTED,
    source: 'asd',
  },
  {
    rule: 'multiple-of',
    area: 'multipleOf',
    add: B,
    remove: N,
    replace:
      'N if the old value is a multiple of the new, B if the new is a multiple of the old (integer ratio within 1e-9), else B both',
    out: INVERTED,
    source: 'asd',
  },
  {
    rule: 'boolean-flag',
    area: 'uniqueItems, readOnly, writeOnly',
    add: 'B if true',
    remove: N,
    replace: 'B if it becomes true',
    out: INVERTED,
    source: 'asd',
  },
  {
    rule: 'pattern',
    area: 'pattern, format',
    add: B,
    remove: N,
    replace: 'B both',
    out: 'add N, remove B, replace B',
    source: 'asd 2.0.2',
  },
  { rule: 'default', area: 'default', add: N, remove: B, replace: B, out: INVERTED, source: 'asd' },
  {
    rule: 'composition-member',
    area: 'oneOf/anyOf member',
    add: N,
    remove: B,
    replace: 'recurse',
    out: INVERTED,
    source: 'asd',
  },
  { rule: 'all-of-member', area: 'allOf member', add: B, remove: N, replace: 'recurse', out: INVERTED, source: 'asd' },
  {
    rule: 'prefix-items',
    area: 'prefixItems position',
    add: B,
    remove: B,
    replace: 'recurse',
    out: INVERTED,
    source: 'POC',
  },
  {
    rule: 'dependent',
    area: 'dependentRequired, dependentSchemas, patternProperties entry',
    add: B,
    remove: N,
    replace: 'per entry',
    out: INVERTED,
    source: 'POC',
  },
  {
    rule: 'schema-keyword',
    area: 'items, additionalProperties, unevaluated*, contains, propertyNames, contentSchema',
    add: B,
    remove: N,
    replace: 'recurse',
    out: INVERTED,
    source: 'asd',
  },
  {
    rule: 'schema-shape',
    area: 'schema becomes false, true or another kind of value',
    add: '-',
    remove: '-',
    replace: 'B (false: tightening, true: loosening)',
    out: INVERTED,
    source: 'POC',
  },
  { rule: 'discriminator', area: 'discriminator', add: B, remove: B, replace: B, out: SAME, source: 'asd 2.0.2' },
  {
    rule: 'content-encoding',
    area: 'contentEncoding, contentMediaType',
    add: B,
    remove: B,
    replace: B,
    out: SAME,
    source: 'POC',
  },
  {
    rule: 'cycle-member',
    area: 'member of a reference cycle added, removed or retargeted',
    add: B,
    remove: B,
    replace: B,
    out: SAME,
    source: 'POC',
  },
  {
    rule: 'constraint',
    area: 'any other schema keyword (not, if/then/else, propertyNames, ...)',
    add: B,
    remove: N,
    replace: B,
    out: 'add N, remove B, replace B',
    source: 'conservative default',
  },
  {
    rule: 'uncovered',
    area: 'any other OpenAPI field (links, callbacks added or removed, ...)',
    add: B,
    remove: B,
    replace: B,
    out: SAME,
    source: 'conservative default',
  },
];

/** Keywords that never change validation. */
export const ANNOTATION_KEYWORDS: ReadonlySet<string> = new Set([
  'title',
  'description',
  '$comment',
  'examples',
  'example',
  'externalDocs',
  'xml',
  'summary',
]);

const MAX_BOUNDS: ReadonlySet<string> = new Set([
  'maximum',
  'exclusiveMaximum',
  'maxLength',
  'maxItems',
  'maxProperties',
  'maxContains',
]);
const MIN_BOUNDS: ReadonlySet<string> = new Set([
  'minimum',
  'exclusiveMinimum',
  'minLength',
  'minItems',
  'minProperties',
  'minContains',
]);

/** The class and rule of a change. */
export interface Verdict {
  readonly class: ChangeClass;
  readonly rule: string;
}

/** A keyword value change: its action, the values on both sides and the side of the data. */
export interface KeywordChange {
  readonly keyword: string;
  readonly action: ChangeAction;
  readonly before?: Json;
  readonly after?: Json;
  readonly side: Side;
}

/** Add tightens, remove loosens, replace is breaking. */
function constraint(change: KeywordChange, rule: string): Verdict {
  if (change.action === 'add') return { class: tighten(change.side), rule };
  if (change.action === 'remove') return { class: loosen(change.side), rule };
  return { class: BREAKING, rule };
}

function bound(change: KeywordChange, max: boolean): Verdict {
  const rule = max ? 'max-bound' : 'min-bound';
  const { before, after } = change;
  if (change.action !== 'replace' || typeof before !== 'number' || typeof after !== 'number')
    return constraint(change, rule);
  const tighter = max ? after < before : after > before;
  return { class: tighter ? tighten(change.side) : loosen(change.side), rule };
}

/** Relative tolerance of an integer ratio: binary floats make `1 / 0.1` or `0.3 / 0.1` miss an integer by an ulp. */
const RATIO_TOLERANCE = 1e-9;

/**
 * Whether `value` is a non-zero integer multiple of `divisor`, tolerant of binary floating point (`1 % 0.1` is not 0
 * in IEEE 754, though 1 is ten times 0.1).
 */
function isMultiple(value: number, divisor: number): boolean {
  const ratio = value / divisor;
  const nearest = Math.round(ratio);
  return Number.isFinite(ratio) && nearest !== 0 && Math.abs(ratio - nearest) <= RATIO_TOLERANCE * Math.abs(ratio);
}

function multipleOf(change: KeywordChange): Verdict {
  const { before, after } = change;
  if (change.action !== 'replace' || typeof before !== 'number' || typeof after !== 'number')
    return constraint(change, 'multiple-of');
  if (isMultiple(before, after)) return { class: loosen(change.side), rule: 'multiple-of' };
  if (isMultiple(after, before)) return { class: tighten(change.side), rule: 'multiple-of' };
  return { class: BREAKING, rule: 'multiple-of' };
}

function flag(change: KeywordChange): Verdict {
  const tighter = change.action !== 'remove' && change.after === true;
  return { class: tighter ? tighten(change.side) : loosen(change.side), rule: 'boolean-flag' };
}

/** A default added helps writers that omit the value; removing or changing it breaks them. */
function defaultValue(change: KeywordChange): Verdict {
  return { class: change.action === 'add' ? loosen(change.side) : tighten(change.side), rule: 'default' };
}

type KeywordRule = (change: KeywordChange) => Verdict;

const BREAKS: KeywordRule = () => ({ class: BREAKING, rule: 'content-encoding' });

const KEYWORD_RULES: Readonly<Record<string, KeywordRule>> = {
  multipleOf,
  uniqueItems: flag,
  readOnly: flag,
  writeOnly: flag,
  pattern: (change) => constraint(change, 'pattern'),
  format: (change) => constraint(change, 'pattern'),
  const: (change) => constraint(change, 'const'),
  default: defaultValue,
  deprecated: () => ({ class: ANNOTATION, rule: 'deprecated' }),
  discriminator: () => ({ class: BREAKING, rule: 'discriminator' }),
  contentEncoding: BREAKS,
  contentMediaType: BREAKS,
};

/** The verdict for a schema keyword whose value is compared as a whole. */
export function keywordVerdict(change: KeywordChange): Verdict {
  const { keyword } = change;
  if (ANNOTATION_KEYWORDS.has(keyword) || keyword.startsWith('x-')) return { class: ANNOTATION, rule: 'annotation' };
  if (MAX_BOUNDS.has(keyword) || MIN_BOUNDS.has(keyword)) return bound(change, MAX_BOUNDS.has(keyword));
  const rule = Object.hasOwn(KEYWORD_RULES, keyword) ? KEYWORD_RULES[keyword] : undefined;
  return rule === undefined ? constraint(change, 'constraint') : rule(change);
}
