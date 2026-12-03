/**
 * Endpoint files (AD §5.4, §8.3 steps 8–9): the inlined Operation Object of an endpoint with its schemas placed by the
 * emitter, its Example Object maps moved to `_examples/<operationId>.yaml` (or `examples/<Model>.yaml` for standard
 * error examples), large inline objects marked for extraction (`--extract-inline`), and the markers
 * `x-aspec-endpoint` (or `x-aspec-webhook`) and `x-aspec-versions: {v1.0: BASELINE}` first.
 */
import type { PlannedChange } from '../../compare/index.ts';
import { ENDPOINT_KEY, WEBHOOK_KEY, fileNameOf, formatRoute, pascalCase, type Route } from '../../layout/index.ts';
import { childContext, isSchemaContext, object, type Context } from '../../oas/index.ts';
import { BASE_VERSION, BASELINE_TAG, VERSIONS_KEY, relativeReference } from '../../revision/index.ts';
import { asciiFold } from '../../store/index.ts';
import {
  childPointer,
  formatPointer,
  getAtPointer,
  getObject,
  getOr,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { SHARED_EXAMPLE_MARKER } from '../plan/errors.ts';
import { segmentsOf } from '../plan/refs.ts';
import { exampleSlot, sharedExample } from './examples.ts';
import { SCHEMA_MARKER, type SchemaEmitter } from './schemas.ts';

export type ExtractMode = 'off' | 'objects' | 'all';

/** Properties an inline object needs before `--extract-inline objects` names it (the GR-003 granularity default). */
export const EXTRACT_THRESHOLD = 5;

export interface EndpointState {
  readonly emitter: SchemaEmitter;
  /** Standard error examples by model, then by example name */
  readonly sharedExamples: Map<string, Map<string, Json>>;
  readonly extract: ExtractMode;
  /** Folded names already used (component names, markers, extractions) */
  readonly taken: Set<string>;
  readonly changes: PlannedChange[];
}

export interface EndpointInput {
  readonly route: Route;
  readonly operationId: string;
  readonly file: string;
  /** Pointer of the operation in the working document */
  readonly pointer: string;
  readonly content: JsonObject;
}

export interface EmittedEndpoint {
  readonly value: JsonObject;
  /** The `_examples` file and its content, when the endpoint has Example Objects */
  readonly examples?: { readonly path: string; readonly value: JsonObject };
}

interface Walk {
  readonly endpoint: EndpointInput;
  readonly state: EndpointState;
  readonly examplesPath: string;
  readonly slots: Map<string, [string, Json][]>;
}

const OPERATION = object('Operation');

function isExampleMap(context: Context): boolean {
  return context.kind === 'map' && context.of.kind === 'object' && context.of.type === 'Example';
}

/** The position part of an extracted name: `Request`, `Response201`, `HeaderXRate`, `Param<name>`, or the pointer words. */
function positionWords(endpoint: EndpointInput, pointer: string): string {
  const segments = segmentsOf(pointer);
  const [head, second, third, fourth] = segments;
  if (head === 'requestBody') return 'Request';
  if (head === 'responses' && third === 'headers') return `Header${pascalCase(String(fourth))}`;
  if (head === 'responses') return `Response${pascalCase(String(second))}`;
  const parameter =
    head === 'parameters' ? getAtPointer(endpoint.content, `/parameters/${String(second)}/name`) : undefined;
  if (typeof parameter === 'string') return `Param${pascalCase(parameter)}`;
  return segments.map(pascalCase).join('');
}

function uniqueName(base: string, taken: Set<string>): string {
  let name = base;
  for (let suffix = 2; taken.has(asciiFold(name)); suffix++) name = `${base}${suffix}`;
  taken.add(asciiFold(name));
  return name;
}

function extracted(value: Json, pointer: string, walk: Walk): Json {
  if (
    walk.state.extract === 'off' ||
    !isJsonObject(value) ||
    value['$ref'] !== undefined ||
    value[SCHEMA_MARKER] !== undefined
  )
    return value;
  const properties = getObject(value, 'properties');
  const count = properties === undefined ? -1 : Object.keys(properties).length;
  if (count < (walk.state.extract === 'all' ? 0 : EXTRACT_THRESHOLD)) return value;
  const name = uniqueName(
    `${pascalCase(walk.endpoint.operationId)}${positionWords(walk.endpoint, pointer)}`,
    walk.state.taken,
  );
  walk.state.changes.push({ type: 'extraction', name, source: `${walk.endpoint.pointer}${pointer}` });
  return { [SCHEMA_MARKER]: name, ...value };
}

function placeExample(walk: Walk, slot: string, [name, example]: readonly [string, Json]): Json {
  const shared = sharedExample(example, SHARED_EXAMPLE_MARKER);
  if (shared.model !== undefined) {
    const map = getOr(walk.state.sharedExamples, shared.model, new Map<string, Json>());
    walk.state.sharedExamples.set(shared.model, map.set(name, shared.example));
    const target = `examples/${fileNameOf(shared.model)}`;
    return { $ref: relativeReference(walk.endpoint.file, target, formatPointer([BASE_VERSION, name])) };
  }
  walk.slots.set(slot, [...getOr(walk.slots, slot, []), [name, example]]);
  return { $ref: relativeReference(walk.endpoint.file, walk.examplesPath, formatPointer([slot, name])) };
}

function node(value: Json, context: Context, pointer: string, walk: Walk): Json {
  if (context.kind === 'opaque') return value;
  if (isSchemaContext(context))
    return walk.state.emitter.schema(extracted(value, pointer, walk), {
      from: walk.endpoint.file,
      endpoint: walk.endpoint.operationId,
      chain: [],
      at: pointer,
    });
  if (isJsonArray(value))
    return value.map((item, index) =>
      node(item, childContext(context, index, item), childPointer(pointer, index), walk),
    );
  return isJsonObject(value) ? objectNode(value, context, pointer, walk) : value;
}

function objectNode(value: JsonObject, context: Context, pointer: string, walk: Walk): JsonObject {
  if (isExampleMap(context)) {
    const slot = exampleSlot(walk.endpoint.content, pointer);
    return objectFromEntries(Object.entries(value).map((entry) => [entry[0], placeExample(walk, slot, entry)]));
  }
  return objectFromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      node(item, childContext(context, key, item), childPointer(pointer, key), walk),
    ]),
  );
}

function markers(route: Route): JsonObject {
  const key = route.kind === 'path' ? ENDPOINT_KEY : WEBHOOK_KEY;
  return { [key]: formatRoute(route), [VERSIONS_KEY]: { [BASE_VERSION]: BASELINE_TAG } };
}

/** Writes one endpoint file (and its `_examples` file). */
export function emitEndpoint(endpoint: EndpointInput, state: EndpointState): EmittedEndpoint {
  const folder = endpoint.file.slice(0, endpoint.file.lastIndexOf('/'));
  const walk: Walk = {
    endpoint,
    state,
    examplesPath: `${folder}/_examples/${fileNameOf(endpoint.operationId)}`,
    slots: new Map(),
  };
  const value = { ...markers(endpoint.route), ...objectNode(endpoint.content, OPERATION, '', walk) };
  if (walk.slots.size === 0) return { value };
  const examples = objectFromEntries([...walk.slots].map(([slot, entries]) => [slot, objectFromEntries(entries)]));
  return { value, examples: { path: walk.examplesPath, value: examples } };
}
