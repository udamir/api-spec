/**
 * The classification rules (AD §7.1, §16.3): the five classes, the direction helpers and the rules for one keyword
 * value, ported from api-smart-diff 2.0.2 (its JSON Schema and OpenAPI 3.x rule sets, `src/jsonSchema/*.ts`,
 * `src/openapi/*.ts`). A rule gives the class of an add, a remove and a replace for data the server reads (`in`:
 * request bodies, parameters) and for data it writes (`out`: responses, response headers); a rule stated once for `in`
 * swaps breaking and non-breaking for `out` (asd's 3-tuple reversal), a 6-tuple states both sides. Callbacks and
 * webhooks swap the sides. Inside `not` a risky change is breaking (asd `riskyClassifier`). A keyword no row names is a
 * constraint (asd: unclassified; aspec stays conservative: add tightens, remove loosens, replace breaks).
 */
import { deepEqual, isJsonArray, isJsonObject, isString, type Json } from '../util/index.ts';
import type { ChangeAction, ChangeClass, Position } from './classifyTypes.ts';
export { CLASSIFICATION_TABLE, type ClassificationRow } from './classifyTable.ts';

export const BREAKING: ChangeClass = 'breaking';
export const RISKY: ChangeClass = 'risky';
export const NON_BREAKING: ChangeClass = 'non-breaking';
export const DEPRECATED: ChangeClass = 'deprecated';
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

/** Severity order: breaking > risky > deprecated > non-breaking > annotation. */
export const SEVERITY: readonly ChangeClass[] = [BREAKING, RISKY, DEPRECATED, NON_BREAKING, ANNOTATION];

/** The worst class of a set, `undefined` for none. */
export function worstClass(classes: Iterable<ChangeClass>): ChangeClass | undefined {
  const present = new Set(classes);
  return SEVERITY.find((item) => present.has(item));
}

/** The class and rule of a change. */
export interface Verdict {
  readonly class: ChangeClass;
  readonly rule: string;
}

/** A keyword of the schema holding the changed keyword, as JSON (`undefined` when absent). */
export type Lookup = (key: string) => Json | undefined;

/** A keyword value change: its action, the values on both sides, the side of the data and the holding schemas. */
export interface KeywordChange {
  readonly keyword: string;
  readonly action: ChangeAction;
  readonly before?: Json;
  readonly after?: Json;
  readonly side: Side;
  /** Inside an odd number of `not`: risky reads as breaking */
  readonly negated?: boolean;
  /** The schemas holding the keyword on each side */
  readonly parents?: { readonly before?: Lookup; readonly after?: Lookup };
  /** The schema is used in an XML media type */
  readonly xml?: boolean;
  /** The holding schema is a property its object lists in `required` */
  readonly requiredProperty?: boolean;
}

/** A class, or one computed from the change. */
export type Slot = ChangeClass | ((change: KeywordChange) => ChangeClass);

/** add, remove, replace. */
export type Triple = readonly [Slot, Slot, Slot];

/** A rule: its id and the slots for data the server reads (`in`) and writes (`out`). */
export interface RuleSpec {
  readonly rule: string;
  readonly in: Triple;
  readonly out: Triple;
}

/** asd `reverseDiffType`: breaking and non-breaking swap, other classes stay. */
export function swap(value: ChangeClass): ChangeClass {
  if (value === BREAKING) return NON_BREAKING;
  return value === NON_BREAKING ? BREAKING : value;
}

function swapped(slot: Slot): Slot {
  return typeof slot === 'function' ? (change: KeywordChange) => swap(slot(change)) : swap(slot);
}

/** A rule stated for `in`; `out` swaps breaking and non-breaking (asd 3-tuple). */
export function directional(rule: string, slots: Triple): RuleSpec {
  return { rule, in: slots, out: [swapped(slots[0]), swapped(slots[1]), swapped(slots[2])] };
}

/** A rule with its own `out` slots (asd 6-tuple). */
export function sided(rule: string, input: Triple, output: Triple): RuleSpec {
  return { rule, in: input, out: output };
}

/** A rule that does not depend on the side (asd `nonDirectional` / `fixed`). */
export function fixed(rule: string, slots: Triple): RuleSpec {
  return { rule, in: slots, out: slots };
}

const ACTION_SLOT: Readonly<Record<ChangeAction, 0 | 1 | 2>> = { add: 0, remove: 1, replace: 2, reorder: 2 };

/** The verdict of a rule for a change; risky inside a negation is breaking. */
export function verdictOf(spec: RuleSpec, change: KeywordChange): Verdict {
  const slot = spec[change.side][ACTION_SLOT[change.action]];
  const value = typeof slot === 'function' ? slot(change) : slot;
  return { class: value === RISKY && change.negated === true ? BREAKING : value, rule: spec.rule };
}

const B = BREAKING;
const N = NON_BREAKING;
const A = ANNOTATION;
const R = RISKY;
const D = DEPRECATED;

const breakingIf = (value: boolean): ChangeClass => (value ? B : N);

function num(value: Json | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function parentOf(change: KeywordChange, which: 'before' | 'after'): Lookup {
  return change.parents?.[which] ?? (() => undefined);
}

/** The holding schema of the side the keyword is on: `before` for a remove, `after` otherwise (asd `typeClassifier`). */
function holder(change: KeywordChange): Lookup {
  return parentOf(change, change.action === 'remove' ? 'before' : 'after');
}

/** asd `isValidSchemaTypes`: the keyword applies when the schema has no `type` or a type it validates. */
function appliesTo(types: readonly string[], change: KeywordChange): boolean {
  const type = holder(change)('type');
  if (type === undefined) return true;
  const list = isJsonArray(type) ? type : [type];
  return types.some((item) => list.includes(item));
}

/** asd `typeClassifier`: a type-specific keyword on a schema of another type is an annotation. */
function typed(types: readonly string[], spec: RuleSpec): RuleSpec {
  const wrap =
    (slot: Slot): Slot =>
    (change) =>
      appliesTo(types, change) ? (typeof slot === 'function' ? slot(change) : slot) : A;
  return {
    rule: spec.rule,
    in: [wrap(spec.in[0]), wrap(spec.in[1]), wrap(spec.in[2])],
    out: [wrap(spec.out[0]), wrap(spec.out[1]), wrap(spec.out[2])],
  };
}

const NUMBER = ['number', 'integer'];

/** `maxLength`, `maxContains`: a smaller maximum breaks writers. */
const MAX = directional('max-bound', [B, N, ({ before, after }) => breakingIf(!isLess(before, after))]);
/** `minLength`, `minItems`, `minProperties`, `minContains`: a larger minimum breaks writers. */
const MIN = directional('min-bound', [B, N, ({ before, after }) => breakingIf(!isLess(after, before))]);

function isLess(a: Json | undefined, b: Json | undefined): boolean {
  const x = num(a);
  const y = num(b);
  return x !== undefined && y !== undefined && x < y;
}

/** asd `effectiveMaxCount`: the item or property count the holding schema allows at most. */
export function effectiveMaxCount(schema: Lookup, type: 'array' | 'object'): number {
  return type === 'array' ? maxItems(schema) : maxProperties(schema);
}

function maxItems(schema: Lookup): number {
  const max = num(schema('maxItems')) ?? Number.POSITIVE_INFINITY;
  const tuple = schema('prefixItems');
  return schema('items') === false ? Math.min(max, isJsonArray(tuple) ? tuple.length : 0) : max;
}

function maxProperties(schema: Lookup): number {
  const max = num(schema('maxProperties')) ?? Number.POSITIVE_INFINITY;
  const closed = schema('additionalProperties') === false && !hasEntries(schema('properties'));
  return closed && !hasEntries(schema('patternProperties')) ? 0 : max;
}

function hasEntries(value: Json | undefined): boolean {
  return isJsonObject(value) && Object.keys(value).length > 0;
}

/**
 * `maxItems`, `maxProperties` (asd `countMaxRule`): a bound where `items: false` or a closed object already allowed no
 * more values rejects nothing that was valid.
 */
/** A maximum that is not raised: the old value is not below the new one (or either is not a number). */
function tighter(change: KeywordChange): boolean {
  return !isLess(change.before, change.after);
}

function countMax(type: 'array' | 'object'): RuleSpec {
  const looser = (change: KeywordChange): boolean => {
    const after = num(change.after);
    return after !== undefined && effectiveMaxCount(parentOf(change, 'before'), type) <= after;
  };
  /** The count allowed is the same on both sides: the bound changes nothing (asd's equivalence check). */
  const same =
    (slot: Slot): Slot =>
    (change) => {
      const count = (which: 'before' | 'after'): number => effectiveMaxCount(parentOf(change, which), type);
      if (count('before') === count('after')) return A;
      return typeof slot === 'function' ? slot(change) : slot;
    };
  return sided(
    'max-bound',
    [
      same((change) => breakingIf(!looser(change))),
      N,
      same((change) => (looser(change) ? N : breakingIf(tighter(change)))),
    ],
    [same(N), B, same((change) => breakingIf(!tighter(change)))],
  );
}

type BoundKind = 'min' | 'max';

interface Bound {
  readonly value: number;
  readonly exclusive: boolean;
}

const BOUND_KEYS: Readonly<Record<BoundKind, readonly [string, string]>> = {
  min: ['minimum', 'exclusiveMinimum'],
  max: ['maximum', 'exclusiveMaximum'],
};

/** > 0 when `a` is the tighter bound, < 0 when `b` is, 0 when they are the same (an absent bound is the loosest). */
function compareBounds(kind: BoundKind, a: Bound | undefined, b: Bound | undefined): number {
  if (a === undefined || b === undefined) return presenceOrder(a) - presenceOrder(b);
  if (a.value !== b.value) return kind === 'min' ? a.value - b.value : b.value - a.value;
  return Number(a.exclusive) - Number(b.exclusive);
}

/** An absent bound is the loosest. */
function presenceOrder(bound: Bound | undefined): number {
  return bound === undefined ? 0 : 1;
}

function integerOnly(schema: Lookup): boolean {
  const type = schema('type');
  const list = isJsonArray(type) ? type : [type];
  return list.includes('integer') && !list.includes('number');
}

function rounded(kind: BoundKind, bound: Bound): Bound {
  const { value, exclusive } = bound;
  if (kind === 'min') return { value: exclusive ? Math.floor(value) + 1 : Math.ceil(value), exclusive: false };
  return { value: exclusive ? Math.ceil(value) - 1 : Math.floor(value), exclusive: false };
}

/** asd `effectiveBound`: the tightest of the inclusive and exclusive bound, rounded on integers. */
export function effectiveBound(schema: Lookup, kind: BoundKind): Bound | undefined {
  const [inclusiveKey, exclusiveKey] = BOUND_KEYS[kind];
  const inclusive = num(schema(inclusiveKey));
  const exclusive = num(schema(exclusiveKey));
  let bound: Bound | undefined = inclusive === undefined ? undefined : { value: inclusive, exclusive: false };
  if (exclusive !== undefined) {
    const candidate = { value: exclusive, exclusive: true };
    if (compareBounds(kind, candidate, bound) > 0) bound = candidate;
  }
  return bound === undefined || !integerOnly(schema) ? bound : rounded(kind, bound);
}

/** Another bound keyword of the kind changed to a number: a removed keyword hands the bound over to it. */
function boundCarried(kind: BoundKind, change: KeywordChange): boolean {
  const before = parentOf(change, 'before');
  const after = parentOf(change, 'after');
  return BOUND_KEYS[kind].some((key) => {
    const value = num(after(key));
    return value !== undefined && value !== num(before(key));
  });
}

/** asd `classifyBound`: numeric bounds compared as the effective bound of the schema on each side. */
function numericBound(kind: BoundKind): RuleSpec {
  const classify =
    (response: boolean): Slot =>
    (change) => {
      const relation = compareBounds(
        kind,
        effectiveBound(parentOf(change, 'after'), kind),
        effectiveBound(parentOf(change, 'before'), kind),
      );
      if (relation === 0) return A;
      if (change.after === undefined && boundCarried(kind, change)) return N;
      if (relation > 0) return response ? N : B;
      return response ? R : N;
    };
  const request = classify(false);
  const response = classify(true);
  return sided('numeric-bound', [request, request, request], [response, response, response]);
}

/** Whether `value` is a non-zero integer multiple of `divisor` within the relative tolerance of binary floats. */
export function isMultiple(value: number, divisor: number): boolean {
  const ratio = value / divisor;
  const nearest = Math.round(ratio);
  return Number.isFinite(ratio) && nearest !== 0 && Math.abs(ratio - nearest) <= 1e-9 * Math.abs(ratio);
}

function multipleBy(a: Json | undefined, b: Json | undefined): boolean {
  const x = num(a);
  const y = num(b);
  return x !== undefined && y !== undefined && isMultiple(x, y);
}

/** `multipleOf` by divisibility: 2 → 1 widens, 1 → 2 narrows, 2 → 3 is unrelated. */
const MULTIPLE_OF = sided(
  'multiple-of',
  [B, N, ({ before, after }) => breakingIf(!multipleBy(before, after))],
  [N, B, ({ before, after }) => breakingIf(!multipleBy(after, before))],
);

const FORMAT_GENERALIZATIONS: Readonly<Record<string, string>> = { int32: 'int64', float: 'double' };

/** A provable generalization: a pattern that accepts everything, `int32` → `int64`, `float` → `double`. */
function generalizes(change: KeywordChange): boolean {
  const { before, after } = change;
  if (!isString(before) || !isString(after)) return false;
  if (change.keyword === 'pattern') return /^\^?\.\*\$?$/.test(after);
  return Object.hasOwn(FORMAT_GENERALIZATIONS, before) && FORMAT_GENERALIZATIONS[before] === after;
}

/** `pattern`, `format`: a changed value breaks both directions, except a provable generalization in a request. */
const GENERALIZATION = sided('pattern', [B, N, (change) => breakingIf(!generalizes(change))], [N, B, B]);

const afterTrue = ({ after }: KeywordChange): ChangeClass => breakingIf(after === true);

/** `uniqueItems`. */
const BOOLEAN = directional('boolean-flag', [afterTrue, N, afterTrue]);

/** `const`, `contentMediaType`, `contentEncoding`, `$dynamicRef`: a value constraint. */
const VALUE_CONSTRAINT = sided('const', [B, N, B], [N, B, B]);
const CONTENT = sided('content-encoding', [B, N, B], [N, B, B]);

/** `default`: request add non-breaking, remove / replace breaking; response annotation. */
const DEFAULT = sided('default', [N, B, B], [A, A, A]);

/** `readOnly` (OpenAPI 3.1): marking a property read-only stops clients from sending it. */
const READ_ONLY = sided('read-only', [afterTrue, N, afterTrue], [N, N, N]);

/** `writeOnly`: a required property marked write-only is no longer returned. */
const WRITE_ONLY = sided(
  'write-only',
  [N, N, N],
  [
    (change) => breakingIf(change.after === true && change.requiredProperty === true),
    N,
    (change) => breakingIf(change.after === true && change.requiredProperty === true),
  ],
);

/** OpenAPI 3.0 `nullable: true` widens the schema by `null`. */
const NULLABLE = sided(
  'nullable',
  [N, ({ before }) => breakingIf(before === true), ({ after }) => breakingIf(after !== true)],
  [afterTrue, N, afterTrue],
);

/** `discriminator` as a whole (its property name and mapping have their own rows). */
const DISCRIMINATOR = fixed('discriminator', [N, N, B]);

const XML_IGNORED = (key: string): boolean => key.startsWith('x-');

/** `xml`: an annotation unless the schema is used in an XML media type and the serialization changes. */
function xmlVerdict(change: KeywordChange): ChangeClass {
  if (change.xml !== true) return A;
  return deepEqual(xmlMapping(change.before), xmlMapping(change.after)) ? A : B;
}

/** The XML mapping without extensions. */
function xmlMapping(value: Json | undefined): Json {
  return isJsonObject(value) ? Object.fromEntries(Object.entries(value).filter(([key]) => !XML_IGNORED(key))) : null;
}

const XML = fixed('xml', [xmlVerdict, xmlVerdict, xmlVerdict]);

/** `if`: without `then`/`else` on either side it has no effect. */
function conditional(value: ChangeClass): Slot {
  return (change) => (hasBranch(parentOf(change, 'before')) || hasBranch(parentOf(change, 'after')) ? value : A);
}

function hasBranch(schema: Lookup): boolean {
  return schema('then') !== undefined || schema('else') !== undefined;
}

const IF = sided(
  'conditional',
  [conditional(B), conditional(N), conditional(B)],
  [conditional(N), conditional(B), conditional(B)],
);

const ANNOTATION_RULE = fixed('annotation', [A, A, A]);
const DEPRECATED_RULE = fixed('deprecated', [D, D, D]);

/** Keywords that never change validation. */
export const ANNOTATION_KEYWORDS: ReadonlySet<string> = new Set([
  'title',
  'description',
  '$comment',
  'examples',
  'example',
  'externalDocs',
  'summary',
  '$schema',
  '$id',
  '$anchor',
  '$dynamicAnchor',
  '$vocabulary',
]);

const KEYWORD_RULES: ReadonlyMap<string, RuleSpec> = new Map<string, RuleSpec>([
  ['multipleOf', typed(NUMBER, MULTIPLE_OF)],
  ['maximum', typed(NUMBER, numericBound('max'))],
  ['exclusiveMaximum', typed(NUMBER, numericBound('max'))],
  ['minimum', typed(NUMBER, numericBound('min'))],
  ['exclusiveMinimum', typed(NUMBER, numericBound('min'))],
  ['maxLength', typed(['string'], MAX)],
  ['minLength', typed(['string'], MIN)],
  ['pattern', typed(['string'], GENERALIZATION)],
  ['format', GENERALIZATION],
  ['maxItems', typed(['array'], countMax('array'))],
  ['minItems', typed(['array'], MIN)],
  ['uniqueItems', typed(['array'], BOOLEAN)],
  ['maxContains', typed(['array'], MAX)],
  ['minContains', typed(['array'], MIN)],
  ['maxProperties', typed(['object'], countMax('object'))],
  ['minProperties', typed(['object'], MIN)],
  ['const', VALUE_CONSTRAINT],
  ['$dynamicRef', VALUE_CONSTRAINT],
  ['contentMediaType', CONTENT],
  ['contentEncoding', CONTENT],
  ['default', DEFAULT],
  ['readOnly', READ_ONLY],
  ['writeOnly', WRITE_ONLY],
  ['nullable', NULLABLE],
  ['deprecated', DEPRECATED_RULE],
  ['discriminator', DISCRIMINATOR],
  ['xml', XML],
  ['if', IF],
]);

/** Add tightens, remove loosens, replace breaks (asd: unclassified; aspec stays conservative). */
const CONSTRAINT = sided('constraint', [B, N, B], [N, B, B]);

/** The rule of a schema keyword whose value is compared as a whole. */
export function keywordRule(keyword: string): RuleSpec {
  if (ANNOTATION_KEYWORDS.has(keyword) || keyword.startsWith('x-')) return ANNOTATION_RULE;
  return KEYWORD_RULES.get(keyword) ?? CONSTRAINT;
}

/** The verdict for a schema keyword whose value is compared as a whole. */
export function keywordVerdict(change: KeywordChange): Verdict {
  return verdictOf(keywordRule(change.keyword), change);
}

/** A keyword that carries its default value where the other side lacks it is no change (asd `withoutDefaultValues`). */
export function isDefaultValued(keyword: string, value: Json): boolean {
  const test = Object.hasOwn(DEFAULT_VALUES, keyword) ? DEFAULT_VALUES[keyword] : undefined;
  return test !== undefined && test(value);
}

const ALL_TYPES = ['array', 'boolean', 'null', 'number', 'object', 'string'];

const isZero = (value: Json): boolean => value === 0;
const isFalseValue = (value: Json): boolean => value === false;
const isTrueSchema = (value: Json): boolean =>
  value === true || (isJsonObject(value) && Object.keys(value).length === 0);
const isAnyType = (value: Json): boolean => isJsonArray(value) && ALL_TYPES.every((type) => value.includes(type));

/** The default value of each keyword that has one (asd `isDefaultValued`). */
const DEFAULT_VALUES: Readonly<Record<string, (value: Json) => boolean>> = {
  minLength: isZero,
  minItems: isZero,
  minProperties: isZero,
  uniqueItems: isFalseValue,
  readOnly: isFalseValue,
  writeOnly: isFalseValue,
  nullable: isFalseValue,
  additionalProperties: isTrueSchema,
  additionalItems: isTrueSchema,
  unevaluatedProperties: isTrueSchema,
  unevaluatedItems: isTrueSchema,
  items: isTrueSchema,
  propertyNames: isTrueSchema,
  type: isAnyType,
};
