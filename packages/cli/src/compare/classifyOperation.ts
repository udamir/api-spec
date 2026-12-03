/**
 * Classification of an operation's structure (AD §16.3): parameters by identity, the request body, responses by status,
 * media types, response headers and callbacks, each schema through `classifySchema.ts` with the side of its position.
 * Every change carries its API context (endpoint, route, direction, status, media type, schema path).
 */
import type { ApiContext } from '../report/index.ts';
import { childPointer, codePointCompare, isString, zip, type Json } from '../util/index.ts';
import { formatSelector } from '../paths/index.ts';
import { childOf, materialize, type ModelNode } from './node.ts';
import { schemaChanges, type SchemaWalk } from './classifySchema.ts';
import {
  ANNOTATION,
  ANNOTATION_KEYWORDS,
  BREAKING,
  NON_BREAKING,
  invertSide,
  type Side,
  type Verdict,
} from './classifyRules.ts';
import type { ChangeAction, ClassifiedChange } from './classifyTypes.ts';

/** The operation being classified. */
export interface OperationScope {
  readonly walk: SchemaWalk;
  readonly route: string;
  readonly endpoint?: string;
  readonly out: ClassifiedChange[];
}

interface Pair {
  readonly before?: ModelNode;
  readonly after?: ModelNode;
}

/** Where a node sits: its pointer, the data side and the API context collected on the way down. */
interface Site {
  readonly pointer: string;
  readonly side: Side;
  readonly context: ApiContext;
}

const DEPTH = 8;

function optionalNode(key: 'before' | 'after', node: ModelNode | undefined): Pair {
  return node === undefined ? {} : { [key]: node };
}

function actionOf(pair: Pair): ChangeAction {
  if (pair.before === undefined) return 'add';
  return pair.after === undefined ? 'remove' : 'replace';
}

function contextOf(scope: OperationScope, site: Site): ApiContext {
  return {
    ...(scope.endpoint === undefined ? {} : { endpoint: scope.endpoint }),
    route: scope.route,
    ...site.context,
  };
}

function emit(scope: OperationScope, site: Site, change: { keyword: string; pair: Pair; verdict: Verdict }): void {
  const { before, after } = change.pair;
  scope.out.push({
    ...change.verdict,
    action: actionOf(change.pair),
    keyword: change.keyword,
    pointer: site.pointer,
    context: contextOf(scope, site),
    ...(before === undefined ? {} : { before: materialize(before, DEPTH) }),
    ...(after === undefined ? {} : { after: materialize(after, DEPTH) }),
  });
}

function entriesOf(node: ModelNode | undefined): readonly (readonly [string, ModelNode])[] {
  return node?.t === 'map' ? node.entries : [];
}

/** The differing keys of two maps in code-point order, with both sides. */
function differing(pair: Pair): [string, Pair][] {
  const before = new Map(entriesOf(pair.before));
  const after = new Map(entriesOf(pair.after));
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort(codePointCompare)
    .map((key): [string, Pair] => [
      key,
      { ...optionalNode('before', before.get(key)), ...optionalNode('after', after.get(key)) },
    ])
    .filter(([, item]) => item.before?.hash !== item.after?.hash);
}

function isMapNode(node: ModelNode | undefined): boolean {
  return node === undefined || node.t === 'map';
}

/** The differing entries of two maps; a side that is not a map (malformed input) is one uncovered change. */
function mapPairs(scope: OperationScope, site: Site, pair: Pair): [string, Pair][] {
  if (isMapNode(pair.before) && isMapNode(pair.after)) return differing(pair);
  emit(scope, site, { keyword: 'value', pair, verdict: { class: BREAKING, rule: 'uncovered' } });
  return [];
}

function child(site: Site, key: string | number, context: ApiContext = {}): Site {
  return { pointer: childPointer(site.pointer, key), side: site.side, context: { ...site.context, ...context } };
}

/** Schema changes at a site; the schema path is relative to the schema root. */
function schema(scope: OperationScope, site: Site, pair: Pair): void {
  for (const item of schemaChanges(scope.walk, pair, site.side)) {
    scope.out.push({
      class: item.class,
      action: item.action,
      keyword: item.keyword,
      rule: item.rule,
      pointer: `${site.pointer}${item.path}`,
      context: contextOf(scope, { ...site, context: { ...site.context, schemaPath: item.path } }),
      ...(item.before === undefined ? {} : { before: item.before }),
      ...(item.after === undefined ? {} : { after: item.after }),
    });
  }
}

/** `x-*` and documentation fields are annotations, `deprecated` too (its own rule); `undefined` for anything else. */
function annotation(key: string): Verdict | undefined {
  if (key === 'deprecated') return { class: ANNOTATION, rule: 'deprecated' };
  const documentation = ANNOTATION_KEYWORDS.has(key) || key === 'tags' || key === 'servers';
  return documentation || key.startsWith('x-') ? { class: ANNOTATION, rule: 'annotation' } : undefined;
}

type FieldHandler = (scope: OperationScope, site: Site, pair: Pair, parents: Pair) => void;

/** Walks the differing fields of two objects with a handler table; other fields are annotations or uncovered. */
function fields(scope: OperationScope, site: Site, pair: Pair, table: Readonly<Record<string, FieldHandler>>): void {
  for (const [key, item] of mapPairs(scope, site, pair)) {
    const at = child(site, key);
    const handler = Object.hasOwn(table, key) ? table[key] : undefined;
    if (handler !== undefined) handler(scope, at, item, pair);
    else
      emit(scope, at, { keyword: key, pair: item, verdict: annotation(key) ?? { class: BREAKING, rule: 'uncovered' } });
  }
}

function isTrue(node: ModelNode | undefined): boolean {
  return node?.t === 'leaf' && node.value === true;
}

/**
 * A `required` flag. For data the server reads (`in`) it is breaking when it becomes `true` (a client must now send
 * it), unless a schema default softens it; for data the server writes (`out`: response headers, callback requests) it
 * is breaking when it stops being `true` (a client relied on it).
 */
function requiredFlag(rule: string, defaultSchema?: (parents: Pair) => boolean): FieldHandler {
  return (scope, site, pair, parents) => {
    const breaks =
      site.side === 'in'
        ? isTrue(pair.after) && defaultSchema?.(parents) !== true
        : isTrue(pair.before) && !isTrue(pair.after);
    emit(scope, site, { keyword: 'required', pair, verdict: { class: breaks ? BREAKING : NON_BREAKING, rule } });
  };
}

function schemaField(scope: OperationScope, site: Site, pair: Pair): void {
  if (pair.before === undefined || pair.after === undefined)
    emit(scope, site, { keyword: 'schema', pair, verdict: { class: BREAKING, rule: 'uncovered' } });
  else schema(scope, site, pair);
}

/** A map whose entries are added (non-breaking), removed (breaking) or compared by `inner`. */
function entries(
  scope: OperationScope,
  at: { readonly site: Site; readonly pair: Pair; readonly rule: string },
  inner: (site: Site, pair: Pair, key: string) => void,
): void {
  for (const [key, item] of mapPairs(scope, at.site, at.pair)) {
    const site = child(at.site, key);
    if (item.before !== undefined && item.after !== undefined) inner(site, item, key);
    else {
      const verdict = { class: item.before === undefined ? NON_BREAKING : BREAKING, rule: at.rule };
      emit(scope, site, { keyword: at.rule, pair: item, verdict });
    }
  }
}

const MEDIA_TYPE: Readonly<Record<string, FieldHandler>> = {
  schema: schemaField,
  encoding: (scope, site, pair) =>
    emit(scope, site, {
      keyword: 'encoding',
      pair,
      verdict: { class: pair.after === undefined ? NON_BREAKING : BREAKING, rule: 'encoding' },
    }),
};

function content(scope: OperationScope, site: Site, pair: Pair): void {
  entries(scope, { site, pair, rule: 'media-type' }, (at, item, mediaType) =>
    fields(scope, { ...at, context: { ...at.context, mediaType } }, item, MEDIA_TYPE),
  );
}

/** Locations whose default `style` is `form`; every other location (and a response header) defaults to `simple`. */
const FORM_LOCATIONS: ReadonlySet<string> = new Set(['query', 'cookie']);

function leafText(node: ModelNode | undefined, key: string): string | undefined {
  const value = childOf(node, key);
  return value?.t === 'leaf' && isString(value.value) ? value.value : undefined;
}

/**
 * The effective `style` of a parameter or header: the explicit value, else `form` for `query` and `cookie` and `simple`
 * for `path`, `header` and a response header (OpenAPI 3.1 §4.8.12.1). A value that is not a string stays distinct.
 */
function styleOf(node: ModelNode | undefined): string {
  const style = childOf(node, 'style');
  if (style === undefined) return FORM_LOCATIONS.has(leafText(node, 'in') ?? '') ? 'form' : 'simple';
  return valueText(style) ?? `#${style.hash}`;
}

/** The effective `explode`: the explicit value, else `true` for the `form` style and `false` for any other. */
function explodeOf(node: ModelNode | undefined): string {
  const explode = childOf(node, 'explode');
  if (explode === undefined) return String(styleOf(node) === 'form');
  return explode.t === 'leaf' && typeof explode.value === 'boolean' ? String(explode.value) : `#${explode.hash}`;
}

/**
 * `style` or `explode` of a parameter or header: breaking when the effective serialization changes (the wire format
 * of the value), an annotation when only its explicitness does (a default written out or dropped).
 */
function serialization(keyword: 'style' | 'explode', effective: (node: ModelNode | undefined) => string): FieldHandler {
  return (scope, site, pair, parents) => {
    const same = effective(parents.before) === effective(parents.after);
    emit(scope, site, { keyword, pair, verdict: { class: same ? ANNOTATION : BREAKING, rule: 'parameter-style' } });
  };
}

function hasSchemaDefault(parents: Pair): boolean {
  return childOf(childOf(parents.after, 'schema'), 'default') !== undefined;
}

const PARAMETER: Readonly<Record<string, FieldHandler>> = {
  name: () => undefined,
  required: requiredFlag('parameter-required', hasSchemaDefault),
  schema: schemaField,
  content,
  style: serialization('style', styleOf),
  explode: serialization('explode', explodeOf),
};

function valueText(node: ModelNode | undefined): string | undefined {
  return node?.t === 'leaf' && isString(node.value) ? node.value : undefined;
}

function parameterId(node: ModelNode): string {
  return `${leafText(node, 'in') ?? ''}\u0000${leafText(node, 'name') ?? ''}`;
}

function parameterSelector(node: ModelNode): string {
  return formatSelector({
    kind: 'fields',
    fields: [
      ['in', leafText(node, 'in') ?? ''],
      ['name', leafText(node, 'name') ?? ''],
    ],
  });
}

function itemsOf(node: ModelNode | undefined): readonly ModelNode[] {
  return node?.t === 'set' ? node.items : [];
}

function unmatched(from: Map<string, ModelNode>, other: Map<string, ModelNode>): ModelNode[] {
  return [...from]
    .filter(([id, node]) => !other.has(id) && leafText(node, 'in') === 'path')
    .map(([, node]) => node)
    .sort((a, b) => codePointCompare(a.src, b.src));
}

/** Path parameters renamed (route keys erase their names): unmatched ones on both sides pair in source order. */
function renamedPathParameters(
  before: Map<string, ModelNode>,
  after: Map<string, ModelNode>,
): (readonly [ModelNode, ModelNode])[] {
  const left = unmatched(before, after);
  const right = unmatched(after, before);
  if (left.length === 0 || left.length !== right.length) return [];
  return zip(left, right);
}

function parameterPairs(pair: Pair): [string, Pair][] {
  const before = new Map(itemsOf(pair.before).map((node) => [parameterId(node), node]));
  const after = new Map(itemsOf(pair.after).map((node) => [parameterId(node), node]));
  const pairs = new Map<string, Pair>();
  for (const [id, node] of before) pairs.set(id, { before: node, ...optionalNode('after', after.get(id)) });
  for (const [id, node] of after) if (!before.has(id)) pairs.set(id, { after: node });
  for (const [from, to] of renamedPathParameters(before, after)) {
    pairs.delete(parameterId(to));
    pairs.set(parameterId(from), { before: from, after: to });
  }
  return [...pairs].sort(([a], [b]) => codePointCompare(a, b));
}

function parameterAdded(node: ModelNode): Verdict {
  const required = childOf(node, 'required');
  const mandatory = required?.t === 'leaf' && required.value === true;
  const softened = childOf(childOf(node, 'schema'), 'default') !== undefined;
  return { class: mandatory && !softened ? BREAKING : NON_BREAKING, rule: 'parameter' };
}

function parameters(scope: OperationScope, site: Site, pair: Pair): void {
  for (const [, item] of parameterPairs(pair))
    if (item.before?.hash !== item.after?.hash) parameterChange(scope, site, item);
}

function parameterChange(scope: OperationScope, site: Site, item: Pair): void {
  const node = item.after ?? item.before;
  /* v8 ignore next -- every pair has at least one side */
  if (node === undefined) return;
  const at = child(site, parameterSelector(node), { direction: 'parameter' });
  if (item.before === undefined) emit(scope, at, { keyword: 'parameter', pair: item, verdict: parameterAdded(node) });
  else if (item.after === undefined)
    emit(scope, at, { keyword: 'parameter', pair: item, verdict: { class: BREAKING, rule: 'parameter' } });
  else parameter(scope, at, { before: item.before, after: item.after });
}

function parameter(scope: OperationScope, site: Site, pair: Required<Pair>): void {
  if (parameterId(pair.before) !== parameterId(pair.after)) {
    const names = {
      ...optionalNode('before', childOf(pair.before, 'name')),
      ...optionalNode('after', childOf(pair.after, 'name')),
    };
    emit(scope, child(site, 'name'), {
      keyword: 'name',
      pair: names,
      verdict: { class: NON_BREAKING, rule: 'path-parameter-name' },
    });
  }
  fields(scope, site, pair, PARAMETER);
}

const HEADER: Readonly<Record<string, FieldHandler>> = {
  required: requiredFlag('body-required'),
  schema: schemaField,
  content,
  style: serialization('style', styleOf),
  explode: serialization('explode', explodeOf),
};

const RESPONSE: Readonly<Record<string, FieldHandler>> = {
  content,
  headers: (scope, site, pair) =>
    entries(scope, { site, pair, rule: 'response-header' }, (at, item) =>
      fields(scope, { ...at, context: { ...at.context, direction: directionOf(at.side, 'header') } }, item, HEADER),
    ),
};

const REQUEST_BODY: Readonly<Record<string, FieldHandler>> = {
  required: requiredFlag('body-required'),
  content,
};

type Direction = NonNullable<ApiContext['direction']>;

function directionOf(side: Side, plain: 'request' | 'response' | 'header'): Direction {
  return side === (plain === 'request' ? 'in' : 'out') ? plain : 'callback';
}

function requestBody(scope: OperationScope, site: Site, pair: Pair): void {
  const at = { ...site, context: { ...site.context, direction: directionOf(site.side, 'request') } };
  if (pair.before === undefined || pair.after === undefined)
    emit(scope, at, {
      keyword: 'requestBody',
      pair,
      verdict: { class: pair.before === undefined ? NON_BREAKING : BREAKING, rule: 'request-body' },
    });
  else fields(scope, at, pair, REQUEST_BODY);
}

function responses(scope: OperationScope, site: Site, pair: Pair): void {
  const outward: Site = { ...site, side: invertSide(site.side) };
  for (const [status, item] of mapPairs(scope, outward, pair)) {
    const at = child(outward, status, { direction: directionOf(outward.side, 'response'), status });
    if (status.startsWith('x-'))
      emit(scope, at, { keyword: status, pair: item, verdict: { class: ANNOTATION, rule: 'annotation' } });
    else if (item.before === undefined || item.after === undefined) {
      const verdict = { class: item.before === undefined ? NON_BREAKING : BREAKING, rule: 'response' };
      emit(scope, at, { keyword: 'response', pair: item, verdict });
    } else fields(scope, at, item, RESPONSE);
  }
}

const METHODS: ReadonlySet<string> = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

/** Callbacks: the callback's requests are data the server writes, so every side swaps. */
function callbacks(scope: OperationScope, site: Site, pair: Pair): void {
  entries(scope, { site, pair, rule: 'operation' }, (callback, item) =>
    entries(scope, { site: callback, pair: item, rule: 'operation' }, (expression, path) => {
      for (const [method, operation] of mapPairs(scope, expression, path)) {
        const at = { ...child(expression, method), side: invertSide(site.side) };
        const both = operation.before !== undefined && operation.after !== undefined;
        if (METHODS.has(method) && both) operationFields(scope, at, operation);
        else emit(scope, at, { keyword: method, pair: operation, verdict: callbackVerdict(method, operation) });
      }
    }),
  );
}

function callbackVerdict(method: string, pair: Pair): Verdict {
  if (!METHODS.has(method)) return annotation(method) ?? { class: BREAKING, rule: 'uncovered' };
  return { class: pair.before === undefined ? NON_BREAKING : BREAKING, rule: 'operation' };
}

const OPERATION: Readonly<Record<string, FieldHandler>> = {
  security: () => undefined,
  operationId: (scope, site, pair) =>
    emit(scope, site, { keyword: 'operationId', pair, verdict: { class: BREAKING, rule: 'operation-id' } }),
  parameters,
  requestBody,
  responses,
  callbacks,
};

/** The fields of an operation (or a callback operation) at a site. */
export function operationFields(scope: OperationScope, site: Site, pair: Pair): void {
  fields(scope, site, pair, OPERATION);
}

/**
 * The site of an operation's root: `in` (its request is data the server reads) for a path operation, `out` for a
 * webhook, whose request the provider writes and the consumer reads, as a callback's.
 */
export function operationSite(side: Side = 'in'): Site {
  return { pointer: '', side, context: {} };
}

/** A value of a model node as JSON (for security facts and root changes). */
export function nodeValue(node: ModelNode): Json {
  return materialize(node, DEPTH);
}
