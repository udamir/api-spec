/**
 * Classification of an operation's structure (AD §16.3) with the OpenAPI 3.x rules of api-smart-diff 2.0.2
 * (`openapi3.rules.ts`, `openapi3.classify.ts`): parameters by identity, the request body, responses by status,
 * media types, encodings, headers, links and callbacks, each schema through `classifySchema.ts` with the side of its
 * position. Every change carries its API context (endpoint, route, direction, status, media type, schema path).
 */
import type { ApiContext } from '../report/index.ts';
import { codePointCompare, isJsonArray, isString, zip } from '../util/index.ts';
import { formatSelector } from '../paths/index.ts';
import { childOf, type ModelNode } from './node.ts';
import { lensOf } from './classifySchema.ts';
import { ANNOTATION, BREAKING, NON_BREAKING, invertSide, type Side, type Verdict } from './classifyRules.ts';
import {
  child,
  emit,
  fields,
  isMapPair,
  keyName,
  mapPairs,
  optionalNode,
  pairedEntries,
  renamedKeys,
  schemaAt,
  valueJson,
  type FieldHandler,
  type OperationScope,
  type PairedEntry,
  type Pair,
  type Site,
} from './classifySite.ts';
import { content, effectiveExplode, effectiveStyle, headers, leafText, links } from './classifyContent.ts';
import type { ChangeClass, ClassifiedChange } from './classifyTypes.ts';

export type { OperationScope } from './classifySite.ts';

const B = BREAKING;
const N = NON_BREAKING;
const A = ANNOTATION;

function isTrue(node: ModelNode | undefined): boolean {
  return node?.t === 'leaf' && node.value === true;
}

function hasSchemaDefault(parents: Pair): boolean {
  return childOf(childOf(parents.after, 'schema'), 'default') !== undefined;
}

/**
 * A parameter's `required` (asd `parameterRequiredClassifyRule`, the same at every side): breaking when it becomes
 * `true` unless the schema has a default.
 */
const parameterRequired: FieldHandler = (scope, site, pair, parents) => {
  const breaks = isTrue(pair.after) && !hasSchemaDefault(parents);
  emit(scope, site, { keyword: 'required', pair, verdict: { class: breaks ? B : N, rule: 'parameter-required' } });
};

/**
 * `required` of a request body or a header (asd `requiredFlagClassifyRule`): for data the server reads it breaks when
 * it becomes `true`; for data it writes (response headers, callback requests) when it stops being `true`.
 */
export const requiredFlag: FieldHandler = (scope, site, pair) => {
  const breaks = site.side === 'in' ? isTrue(pair.after) : isTrue(pair.before) && !isTrue(pair.after);
  emit(scope, site, { keyword: 'required', pair, verdict: { class: breaks ? B : N, rule: 'body-required' } });
};

const PRIMITIVES: ReadonlySet<string> = new Set(['string', 'number', 'integer', 'boolean', 'null']);

/** A parameter whose schema admits primitive types only: `explode` does not change its serialization. */
function primitive(node: ModelNode | undefined): boolean {
  const type = childOf(childOf(node, 'schema'), 'type');
  const value = type === undefined ? [] : valueJson(type);
  const list = isJsonArray(value) ? value : [value];
  return list.length > 0 && list.every((item) => isString(item) && PRIMITIVES.has(item));
}

/** `style` or `explode`: breaking when the effective serialization changes, an annotation otherwise. */
function serialization(keyword: 'style' | 'explode', effective: (node: ModelNode | undefined) => string): FieldHandler {
  return (scope, site, pair, parents) => {
    const same =
      effective(parents.before) === effective(parents.after) ||
      (keyword === 'explode' && primitive(parents.before) && primitive(parents.after));
    emit(scope, site, { keyword, pair, verdict: { class: same ? A : B, rule: 'parameter-style' } });
  };
}

/** `allowEmptyValue`, `allowReserved` (query parameters only): adding is harmless, taking the permission away breaks. */
function queryOnly(keyword: string): FieldHandler {
  return (scope, site, pair, parents) => {
    const location = leafText(parents.after, 'in');
    const breaks = pair.after === undefined || (pair.before !== undefined && !isTrue(pair.after));
    const cls: ChangeClass = location !== 'query' ? A : breaks ? B : N;
    emit(scope, site, { keyword, pair, verdict: { class: cls, rule: 'parameter-style' } });
  };
}

/** A schema added or removed where one is required: breaking at every side (asd parameter `schema`). */
function parameterSchema(scope: OperationScope, site: Site, pair: Pair, parents: Pair): void {
  if (pair.before === undefined || pair.after === undefined) {
    emit(scope, site, { keyword: 'schema', pair, verdict: { class: B, rule: 'schema-presence' } });
    return;
  }
  const formQuery = leafText(parents.after, 'in') === 'query' && effectiveStyle(parents.after) === 'form';
  for (const change of schemaAt(scope, { site, lens: lensOf(site.side) }, pair))
    scope.out.push(formQuery && singleValueToArray(change) ? { ...change, class: N } : change);
}

/** A form-style query parameter accepts a single value where an array is expected (asd `paramSchemaTypeClassifyRule`). */
function singleValueToArray(change: ClassifiedChange): boolean {
  return change.context.schemaPath === '/type' && change.before === 'string' && change.after === 'array';
}

const PARAMETER: Readonly<Record<string, FieldHandler>> = {
  name: () => undefined,
  required: parameterRequired,
  schema: parameterSchema,
  content,
  style: serialization('style', effectiveStyle),
  explode: serialization('explode', effectiveExplode),
  allowEmptyValue: queryOnly('allowEmptyValue'),
  allowReserved: queryOnly('allowReserved'),
};

const IGNORED_HEADERS: ReadonlySet<string> = new Set(['accept', 'content-type', 'authorization']);

/** OAS: header parameters named `Accept`, `Content-Type` or `Authorization` are ignored. */
function ignoredHeader(node: ModelNode): boolean {
  return leafText(node, 'in') === 'header' && IGNORED_HEADERS.has(String(leafText(node, 'name')).toLowerCase());
}

/** Parameters pair by location and name; header names are case-insensitive. */
function parameterId(node: ModelNode): string {
  const location = leafText(node, 'in') ?? '';
  const name = leafText(node, 'name') ?? '';
  return `${location}\u0000${location === 'header' ? name.toLowerCase() : name}`;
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

interface Parameters {
  readonly before: Map<string, ModelNode>;
  readonly after: Map<string, ModelNode>;
}

function parameterPairs(params: Parameters): [string, Pair][] {
  const { before, after } = params;
  const pairs = new Map<string, Pair>();
  for (const [id, node] of before) pairs.set(id, { before: node, ...optionalNode('after', after.get(id)) });
  for (const [id, node] of after) if (!before.has(id)) pairs.set(id, { after: node });
  for (const [from, to] of renamedPathParameters(before, after)) {
    pairs.delete(parameterId(to));
    pairs.set(parameterId(from), { before: from, after: to });
  }
  return [...pairs].sort(([a], [b]) => codePointCompare(a, b));
}

/** The properties of an exploded form-style object query parameter: each is sent as a query parameter of its own. */
function explodedProperties(node: ModelNode): readonly (readonly [string, ModelNode])[] | undefined {
  if (!explodedForm(node)) return undefined;
  const properties = childOf(childOf(node, 'schema'), 'properties');
  const list = properties?.t === 'omap' ? properties.entries : [];
  return list.length > 0 ? list : undefined;
}

/** A query parameter in the `form` style, exploded. */
function explodedForm(node: ModelNode): boolean {
  return leafText(node, 'in') === 'query' && effectiveStyle(node) === 'form' && effectiveExplode(node) === 'true';
}

function queryNamed(list: Map<string, ModelNode>, name: string): ModelNode | undefined {
  return list.get(`query\u0000${name}`);
}

/**
 * The exploded object parameter `object` (one side) and the query parameters of the other side serialize the same
 * requests: every property is a parameter there with the same schema, which the object side does not declare itself
 * (asd `sameSerialization`).
 */
function sameSerialization(object: ModelNode, own: Map<string, ModelNode>, other: Map<string, ModelNode>): boolean {
  const properties = explodedProperties(object);
  return (
    properties !== undefined &&
    properties.every(
      ([name, schema]) =>
        queryNamed(own, name) === undefined && childOf(queryNamed(other, name), 'schema')?.hash === schema.hash,
    )
  );
}

/** A query parameter that is a property of an exploded object parameter of the other side serializing alike. */
function explodedProperty(node: ModelNode, own: Map<string, ModelNode>, other: Map<string, ModelNode>): boolean {
  const name = leafText(node, 'in') === 'query' ? leafText(node, 'name') : undefined;
  if (name === undefined) return false;
  return [...other.values()].some(
    (object) =>
      explodedProperties(object)?.some(([property]) => property === name) === true &&
      !own.has(parameterId(object)) &&
      sameSerialization(object, other, own),
  );
}

/** A parameter added or removed that changes no request: an ignored header, or the same serialization. */
function serializesAlike(node: ModelNode, own: Map<string, ModelNode>, other: Map<string, ModelNode>): boolean {
  return ignoredHeader(node) || sameSerialization(node, own, other) || explodedProperty(node, own, other);
}

function parameterAdded(node: ModelNode, params: Parameters): Verdict {
  if (serializesAlike(node, params.after, params.before)) return { class: A, rule: 'parameter' };
  const mandatory = isTrue(childOf(node, 'required'));
  const softened = childOf(childOf(node, 'schema'), 'default') !== undefined;
  return { class: mandatory && !softened ? B : N, rule: 'parameter' };
}

function parameterRemoved(node: ModelNode, params: Parameters): Verdict {
  return { class: serializesAlike(node, params.before, params.after) ? A : B, rule: 'parameter' };
}

function parameters(scope: OperationScope, site: Site, pair: Pair): void {
  const params: Parameters = {
    before: new Map(itemsOf(pair.before).map((node) => [parameterId(node), node])),
    after: new Map(itemsOf(pair.after).map((node) => [parameterId(node), node])),
  };
  for (const [, item] of parameterPairs(params))
    if (item.before?.hash !== item.after?.hash) parameterChange(scope, { site, params }, item);
}

function parameterChange(scope: OperationScope, at: { site: Site; params: Parameters }, item: Pair): void {
  const node = item.after ?? item.before;
  /* v8 ignore next -- every pair has at least one side */
  if (node === undefined) return;
  const site = child(at.site, parameterSelector(node), { direction: 'parameter' });
  if (ignoredHeader(node))
    emit(scope, site, { keyword: 'parameter', pair: item, verdict: { class: A, rule: 'parameter' } });
  else if (item.before === undefined)
    emit(scope, site, { keyword: 'parameter', pair: item, verdict: parameterAdded(node, at.params) });
  else if (item.after === undefined)
    emit(scope, site, { keyword: 'parameter', pair: item, verdict: parameterRemoved(node, at.params) });
  else parameter(scope, site, { before: item.before, after: item.after });
}

/** A parameter on both sides; a renamed path parameter is non-breaking, a header name changed in case an annotation. */
function parameter(scope: OperationScope, site: Site, pair: Required<Pair>): void {
  const names = { before: childOf(pair.before, 'name'), after: childOf(pair.after, 'name') };
  if (names.before?.hash !== names.after?.hash) {
    const header = leafText(pair.before, 'in') === 'header';
    emit(scope, child(site, 'name'), {
      keyword: 'name',
      pair: { ...optionalNode('before', names.before), ...optionalNode('after', names.after) },
      verdict: { class: header ? A : N, rule: 'parameter-name' },
    });
  }
  fields(scope, site, pair, PARAMETER);
}

const REQUEST_BODY: Readonly<Record<string, FieldHandler>> = {
  required: requiredFlag,
  content,
};

type Direction = NonNullable<ApiContext['direction']>;

function directionOf(side: Side, plain: 'request' | 'response' | 'header'): Direction {
  return side === (plain === 'request' ? 'in' : 'out') ? plain : 'callback';
}

/** The request body (asd `requestBodyClassifyRule`, the same at every side): a required one added breaks callers. */
function requestBody(scope: OperationScope, site: Site, pair: Pair): void {
  const at = { ...site, context: { ...site.context, direction: directionOf(site.side, 'request') } };
  if (pair.before !== undefined && pair.after !== undefined) {
    fields(scope, at, pair, REQUEST_BODY);
    return;
  }
  const breaks = pair.after === undefined || isTrue(childOf(pair.after, 'required'));
  emit(scope, at, { keyword: 'requestBody', pair, verdict: { class: breaks ? B : N, rule: 'request-body' } });
}

const RESPONSE: Readonly<Record<string, FieldHandler>> = {
  content,
  headers: (scope, site, pair) =>
    headers(scope, { ...site, context: { ...site.context, direction: directionOf(site.side, 'header') } }, pair),
  links,
};

const isRange = (code: string): boolean => /^[1-5]xx$/i.test(code);

/** An explicit code and the range of its class are the same response (asd `responsesMappingResolver`). */
function sameClass(a: string, b: string): boolean {
  return isRange(a) !== isRange(b) && a[0] === b[0] && /^[1-5]/.test(a);
}

/** A status mapped to another key: case-only is an annotation, a code widened to its range breaks, narrowed does not. */
function statusRename(from: string, to: string): Verdict {
  if (from.toLowerCase() === to.toLowerCase()) return { class: A, rule: 'response' };
  return { class: isRange(to) ? B : N, rule: 'response' };
}

/** A response removed: a success outcome clients rely on breaks them; a non-success or `default` one does not. */
function responseRemoved(status: string): ChangeClass {
  return status.startsWith('2') ? B : N;
}

function responseEntry(scope: OperationScope, outward: Site, entry: PairedEntry): void {
  const { keys, nodes } = entry;
  const status = keys.after ?? keyName(keys);
  const at = child(outward, keyName(keys), { direction: directionOf(outward.side, 'response'), status });
  const { before, after } = nodes;
  if (status.startsWith('x-') || before === undefined || after === undefined) {
    emit(scope, at, {
      keyword: status.startsWith('x-') ? status : 'response',
      pair: nodes,
      verdict: responseVerdict(status, nodes),
    });
    return;
  }
  const renamed = renamedKeys(keys);
  if (renamed !== undefined)
    emit(scope, at, { keyword: 'response', pair: {}, verdict: statusRename(renamed.from, renamed.to) });
  if (before.hash !== after.hash) fields(scope, at, nodes, RESPONSE);
}

/** An extension under `responses` (an annotation), or a response added or removed. */
function responseVerdict(status: string, nodes: Pair): Verdict {
  if (status.startsWith('x-')) return { class: A, rule: 'annotation' };
  return { class: nodes.before === undefined ? N : responseRemoved(status), rule: 'response' };
}

function responses(scope: OperationScope, site: Site, pair: Pair): void {
  const outward: Site = { ...site, side: invertSide(site.side) };
  if (!isMapPair(pair)) {
    mapPairs(scope, outward, pair);
    return;
  }
  for (const entry of pairedEntries(pair, [(a, b) => a.toLowerCase() === b.toLowerCase(), sameClass]))
    responseEntry(scope, outward, entry);
}

const METHODS: ReadonlySet<string> = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

/** A map whose entries are added (non-breaking), removed (breaking) or compared by `inner`. */
function entries(
  scope: OperationScope,
  at: { readonly site: Site; readonly pair: Pair; readonly rule: string },
  inner: (site: Site, pair: Pair) => void,
): void {
  for (const [key, item] of mapPairs(scope, at.site, at.pair)) {
    const site = child(at.site, key);
    if (item.before !== undefined && item.after !== undefined) inner(site, item);
    else {
      const verdict = { class: item.before === undefined ? N : B, rule: at.rule };
      emit(scope, site, { keyword: at.rule, pair: item, verdict });
    }
  }
}

/** Callbacks: the callback's requests are data the server writes, so every side swaps. */
function callbacks(scope: OperationScope, site: Site, pair: Pair): void {
  entries(scope, { site, pair, rule: 'callback' }, (callback, item) =>
    entries(scope, { site: callback, pair: item, rule: 'callback' }, (expression, path) => {
      for (const [method, operation] of mapPairs(scope, expression, path)) {
        const at = { ...child(expression, method), side: invertSide(site.side) };
        const both = operation.before !== undefined && operation.after !== undefined;
        if (METHODS.has(method) && both) operationFields(scope, at, operation);
        else emit(scope, at, { keyword: method, pair: operation, verdict: callbackVerdict(method, operation) });
      }
    }),
  );
}

/** A callback operation added or removed; other path item fields are documentation (asd path item rules). */
function callbackVerdict(method: string, pair: Pair): Verdict {
  if (!METHODS.has(method)) return { class: A, rule: 'annotation' };
  return { class: pair.before === undefined ? N : B, rule: 'operation' };
}

const OPERATION: Readonly<Record<string, FieldHandler>> = {
  security: () => undefined,
  operationId: (scope, site, pair) =>
    emit(scope, site, { keyword: 'operationId', pair, verdict: { class: A, rule: 'operation-id' } }),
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
export function nodeValue(node: ModelNode): ReturnType<typeof valueJson> {
  return valueJson(node);
}
