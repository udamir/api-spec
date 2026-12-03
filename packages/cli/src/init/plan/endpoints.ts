/**
 * Step 5 of the pipeline (AD §8.3, §5.4): one endpoint per operation and webhook operation. Path Items are resolved,
 * path-level `parameters` and `servers` are copied into every operation of the path (operation parameters win by
 * `in` + `name`), path-level `summary`, `description` and extensions are kept for `x-aspec-paths`. Operation ids come
 * from the input, `--operation-id <route>=<id>` or the resource rule; a duplicate (after ASCII case folding), an id
 * over the name budget or an unknown `--operation-id` route stops `init` (OA-002); IT-002 says when most ids were
 * generated.
 */
import type { PlannedChange } from '../../compare/index.ts';
import { fitsNameBudget, generateOperationIds, routeKey, type Route } from '../../layout/index.ts';
import { HTTP_METHODS } from '../../oas/index.ts';
import type { Finding } from '../../report/index.ts';
import { asciiFold } from '../../store/index.ts';
import {
  childPointer,
  getArray,
  getObject,
  getProp,
  getString,
  isJsonObject,
  objectFromEntries,
  pushTo,
  sortCodePoint,
  zip,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { InitStop, initFinding } from '../findings.ts';
import { internalPointer, nodeAt, refOf, siblingsOf, textOf } from './refs.ts';

export interface PlannedEndpoint {
  readonly route: Route;
  readonly operationId: string;
  /** The id came from the resource rule */
  readonly generated: boolean;
  /** Pointer of the operation in the working document */
  readonly pointer: string;
  /** The Operation Object: path-level fields pushed down, `operationId` removed */
  readonly operation: JsonObject;
}

export interface EndpointPlan {
  readonly endpoints: readonly PlannedEndpoint[];
  /** `x-aspec-paths`: path-level summary, description and extensions by path */
  readonly pathFields: JsonObject;
  readonly changes: readonly PlannedChange[];
  readonly findings: readonly Finding[];
}

interface RawOperation {
  readonly route: Route;
  readonly pointer: string;
  readonly operation: JsonObject;
  readonly pathItem: JsonObject;
}

const PATH_FIELDS = new Set(['summary', 'description']);
const MAX_PATH_ITEM_CHAIN = 16;

/** A Path Item with its internal `$ref` followed (siblings of the reference win). */
export function resolvePathItem(doc: JsonObject, item: Json, depth = 0): JsonObject {
  if (!isJsonObject(item)) return {};
  const ref = refOf(item);
  const pointer = ref === undefined ? undefined : internalPointer(ref);
  const target = pointer === undefined || depth > MAX_PATH_ITEM_CHAIN ? undefined : nodeAt(doc, pointer);
  if (target === undefined) return item;
  return { ...resolvePathItem(doc, target, depth + 1), ...siblingsOf(item) };
}

function itemOperations(kind: 'paths' | 'webhooks', key: string, pathItem: JsonObject): RawOperation[] {
  return HTTP_METHODS.flatMap((method): RawOperation[] => {
    const operation = getObject(pathItem, method);
    if (operation === undefined) return [];
    const upper = method.toUpperCase();
    const route: Route =
      kind === 'paths' ? { kind: 'path', method: upper, path: key } : { kind: 'webhook', method: upper, name: key };
    return [{ route, pointer: childPointer(childPointer(`/${kind}`, key), method), operation, pathItem }];
  });
}

function rawOperations(doc: JsonObject): RawOperation[] {
  return (['paths', 'webhooks'] as const).flatMap((kind) =>
    Object.entries(getObject(doc, kind) ?? {}).flatMap(([key, item]) =>
      itemOperations(kind, key, resolvePathItem(doc, item)),
    ),
  );
}

function parameterKey(doc: JsonObject, parameter: Json): string {
  const ref = refOf(parameter);
  const pointer = ref === undefined ? undefined : internalPointer(ref);
  const value = pointer === undefined ? parameter : (nodeAt(doc, pointer) ?? parameter);
  if (!isJsonObject(value)) return '';
  return `${textOf(getProp(value, 'in'))}\u0000${textOf(getProp(value, 'name'))}`;
}

function pushedDown(doc: JsonObject, raw: RawOperation): JsonObject {
  const own = getArray(raw.operation, 'parameters') ?? [];
  const inherited = getArray(raw.pathItem, 'parameters') ?? [];
  const ownKeys = new Set(own.map((parameter) => parameterKey(doc, parameter)));
  const parameters = [...own, ...inherited.filter((parameter) => !ownKeys.has(parameterKey(doc, parameter)))];
  const servers = getProp(raw.operation, 'servers') ?? getProp(raw.pathItem, 'servers');
  const entries = Object.entries(raw.operation).filter(
    ([key]) => key !== 'operationId' && key !== 'parameters' && key !== 'servers',
  );
  return objectFromEntries([
    ...entries,
    ...(parameters.length > 0 || getProp(raw.operation, 'parameters') !== undefined
      ? [['parameters', parameters] as const]
      : []),
    ...(servers === undefined ? [] : [['servers', servers] as const]),
  ]);
}

function pathFieldsOf(doc: JsonObject): JsonObject {
  const fields: [string, Json][] = [];
  for (const [key, item] of Object.entries(getObject(doc, 'paths') ?? {})) {
    const resolved = resolvePathItem(doc, item);
    const kept = Object.entries(resolved).filter(
      ([name]) => PATH_FIELDS.has(name) || (name.startsWith('x-') && !name.startsWith('x-aspec-')),
    );
    if (kept.length > 0) fields.push([key, objectFromEntries(kept)]);
  }
  return objectFromEntries(fields);
}

function routeText(route: Route): string {
  return `${route.method} ${route.kind === 'path' ? route.path : route.name}`;
}

interface IdChoice {
  readonly id: string;
  readonly generated: boolean;
  readonly change?: PlannedChange;
}

/** A flagged id replaces the input's id at its route only (a rename by id would also rename a duplicate). */
function flaggedChoice(raw: RawOperation, flagged: string): IdChoice {
  const change: PlannedChange = { type: 'generated-operation-id', route: routeText(raw.route), operationId: flagged };
  return { id: flagged, generated: false, change };
}

function explicitChoice(raw: RawOperation, flags: ReadonlyMap<string, string>): IdChoice {
  const flagged = flags.get(routeKey(raw.route));
  if (flagged !== undefined) return flaggedChoice(raw, flagged);
  return { id: textOf(getProp(raw.operation, 'operationId')), generated: false };
}

function chooseIds(raws: readonly RawOperation[], flags: ReadonlyMap<string, string>): IdChoice[] {
  const missing = raws.filter(
    (raw) => getString(raw.operation, 'operationId') === undefined && !flags.has(routeKey(raw.route)),
  );
  const generated = generateOperationIds(
    missing.map((raw) => ({
      method: raw.route.method,
      path: raw.route.kind === 'path' ? raw.route.path : `/${raw.route.name}`,
    })),
  ).ids;
  const byRaw = new Map(
    zip(missing, [...generated]).map(([raw, id]): [RawOperation, IdChoice] => [
      raw,
      { id, generated: true, change: { type: 'generated-operation-id', route: routeText(raw.route), operationId: id } },
    ]),
  );
  return raws.map((raw) => byRaw.get(raw) ?? explicitChoice(raw, flags));
}

function idFindings(
  raws: readonly RawOperation[],
  choices: readonly IdChoice[],
  flags: ReadonlyMap<string, string>,
): Finding[] {
  const routesByFold = new Map<string, string[]>();
  for (const [raw, choice] of zip(raws, choices)) pushTo(routesByFold, asciiFold(choice.id), routeText(raw.route));
  const duplicates = [...routesByFold]
    .filter(([, routes]) => routes.length > 1)
    .map(([id, routes]) => initFinding('OA-002', { template: 'duplicate', actual: { operationId: id, routes } }));
  const invalid = choices
    .filter((choice) => !fitsNameBudget(choice.id) || choice.id === '')
    .map((choice) =>
      initFinding('OA-002', { template: choice.id === '' ? 'invalid-id' : 'too-long', actual: choice.id }),
    );
  const known = new Set(raws.map((raw) => routeKey(raw.route)));
  const unknown = sortCodePoint([...flags.keys()].filter((key) => !known.has(key))).map((key) =>
    initFinding('OA-002', { template: 'unknown-route', actual: key }),
  );
  return [...duplicates, ...invalid, ...unknown];
}

function generatedFinding(choices: readonly IdChoice[]): Finding[] {
  const count = choices.filter((choice) => choice.generated).length;
  if (count * 2 <= choices.length) return [];
  return [initFinding('IT-002', { template: 'generated', vars: { count, total: choices.length } })];
}

/** Plans the endpoints of the working document; a naming problem stops the pipeline. */
export function planEndpoints(doc: JsonObject, flags: ReadonlyMap<string, string>): EndpointPlan {
  const raws = rawOperations(doc);
  const choices = chooseIds(raws, flags);
  const problems = idFindings(raws, choices, flags);
  if (problems.length > 0) throw new InitStop(problems);
  const endpoints = zip(raws, choices).map(([raw, choice]): PlannedEndpoint => ({
    route: raw.route,
    operationId: choice.id,
    generated: choice.generated,
    pointer: raw.pointer,
    operation: pushedDown(doc, raw),
  }));
  return {
    endpoints,
    pathFields: pathFieldsOf(doc),
    changes: choices.flatMap((choice) => (choice.change === undefined ? [] : [choice.change])),
    findings: generatedFinding(choices),
  };
}
