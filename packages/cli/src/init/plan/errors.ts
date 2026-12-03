/**
 * Shared error responses (AD §8.4 rule 4, §4.1 `examples/`): a `components/responses` entry used only in error
 * positions whose content schemas are inline is lifted before placement. Each inline schema becomes a component named
 * after the response (one per distinct schema; the media type is appended when they differ), which placement then
 * treats as an error model; its Example Objects are marked as standard examples, which go to `examples/<Model>.yaml`.
 * The examples of a shared error response whose schema references a component are standard examples of that component
 * (AD §8.4 rule 7), unless an example name of that model is already taken by another value.
 */
import type { PlannedChange } from '../../compare/index.ts';
import { pascalCase } from '../../layout/index.ts';
import { asciiFold } from '../../store/index.ts';
import {
  canonicalJson,
  formatPointer,
  getObject,
  getOr,
  isJsonObject,
  objectFromEntries,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { HTTP_METHODS } from '../../oas/index.ts';
import { componentName, refOf, schemaRef } from './refs.ts';

/** Marks an Example Object of a standard error response with the model whose examples file holds it. */
export const SHARED_EXAMPLE_MARKER = 'x-aspec-init-example';

export interface LiftedResponse {
  readonly response: string;
  readonly media: string;
  readonly model: string;
}

export interface Lifted {
  readonly doc: JsonObject;
  readonly lifted: readonly LiftedResponse[];
  readonly changes: readonly PlannedChange[];
}

/** Whether a status of a responses map is an error position (4xx, 5xx, ranges, or `default` next to a success). */
export function isErrorStatus(status: string, statuses: readonly string[]): boolean {
  if (/^[45]/.test(status)) return true;
  return status === 'default' && statuses.some((other) => other.startsWith('2'));
}

function operationsOf(pathItem: Json): JsonObject[] {
  if (!isJsonObject(pathItem)) return [];
  return HTTP_METHODS.flatMap((method) => {
    const operation = getObject(pathItem, method);
    return operation === undefined ? [] : [operation, ...callbackOperations(operation)];
  });
}

function callbackOperations(operation: JsonObject): JsonObject[] {
  return Object.values(getObject(operation, 'callbacks') ?? {}).flatMap((callback) =>
    isJsonObject(callback) ? Object.values(callback).flatMap(operationsOf) : [],
  );
}

/** Status classes in which each response component is used (`error` or `success`). */
export function responseClasses(operations: readonly JsonObject[]): Map<string, Set<'error' | 'success'>> {
  const classes = new Map<string, Set<'error' | 'success'>>();
  for (const operation of operations.flatMap((op) => [op, ...callbackOperations(op)])) {
    const responses = getObject(operation, 'responses') ?? {};
    const statuses = Object.keys(responses);
    for (const [status, response] of Object.entries(responses)) {
      const ref = refOf(response);
      const name = ref === undefined ? undefined : componentName(ref, 'responses');
      if (name === undefined) continue;
      const set = classes.get(name) ?? new Set();
      set.add(isErrorStatus(status, statuses) ? 'error' : 'success');
      classes.set(name, set);
    }
  }
  return classes;
}

function inlineSchemas(content: JsonObject): [string, JsonObject][] {
  return Object.entries(content).flatMap(([media, item]): [string, JsonObject][] => {
    const schema = isJsonObject(item) ? getObject(item, 'schema') : undefined;
    return schema === undefined || refOf(schema) !== undefined ? [] : [[media, schema]];
  });
}

function modelName(wanted: string, taken: Set<string>): string {
  const base = wanted === '' ? 'Error' : wanted;
  let name = taken.has(asciiFold(base)) ? `${base}Response` : base;
  const stem = name;
  for (let suffix = 2; taken.has(asciiFold(name)); suffix++) name = `${stem}${suffix}`;
  taken.add(asciiFold(name));
  return name;
}

function markExamples(media: JsonObject, model: string): JsonObject {
  const examples = getObject(media, 'examples');
  if (examples === undefined) return media;
  const marked = objectFromEntries(
    Object.entries(examples).map(([name, example]) => [
      name,
      isJsonObject(example) ? { ...example, [SHARED_EXAMPLE_MARKER]: model } : example,
    ]),
  );
  return { ...media, examples: marked };
}

interface LiftContext {
  readonly taken: Set<string>;
  readonly schemas: [string, Json][];
  readonly lifted: LiftedResponse[];
  /** Entries of `examples/<Model>.yaml` claimed so far: model → example name → canonical JSON */
  readonly claims: Map<string, Map<string, string>>;
}

function exampleObjects(examples: JsonObject): [string, JsonObject][] {
  return Object.entries(examples).flatMap(([name, example]): [string, JsonObject][] =>
    isJsonObject(example) ? [[name, example]] : [],
  );
}

/** Marks the examples of a media item whose schema references `model`, when no entry clashes with a claimed one. */
function markReferenced(item: JsonObject, model: string, context: LiftContext): JsonObject {
  const examples = exampleObjects(getObject(item, 'examples') ?? {});
  const claimed = getOr(context.claims, model, new Map<string, string>());
  const clash = examples.some(
    ([name, example]) => (claimed.get(name) ?? canonicalJson(example)) !== canonicalJson(example),
  );
  if (examples.length === 0 || clash) return item;
  for (const [name, example] of examples) claimed.set(name, canonicalJson(example));
  context.claims.set(model, claimed);
  return markExamples(item, model);
}

interface MediaLift {
  readonly response: string;
  readonly distinct: number;
  readonly byText: Map<string, string>;
}

function liftMedia(lift: MediaLift, [media, item]: readonly [string, JsonObject], context: LiftContext): Json {
  const schema = getObject(item, 'schema');
  if (schema === undefined) return item;
  const ref = refOf(schema);
  if (ref !== undefined) {
    const component = componentName(ref);
    return component === undefined ? item : markReferenced(item, component, context);
  }
  const text = canonicalJson(schema);
  const base = pascalCase(lift.response) + (lift.distinct > 1 ? pascalCase(media) : '');
  const known = lift.byText.get(text);
  const model = known ?? modelName(base, context.taken);
  if (known === undefined) context.schemas.push([model, schema]);
  lift.byText.set(text, model);
  context.lifted.push({ response: lift.response, media, model });
  return markExamples({ ...item, schema: { $ref: schemaRef(model) } }, model);
}

interface Liftable {
  readonly response: JsonObject;
  readonly content: JsonObject;
}

function liftResponse(name: string, { response, content }: Liftable, context: LiftContext): JsonObject {
  const distinct = new Set(inlineSchemas(content).map(([, schema]) => canonicalJson(schema))).size;
  const lift: MediaLift = { response: name, distinct, byText: new Map() };
  const lifted = Object.entries(content).map(([media, item]): [string, Json] => [
    media,
    isJsonObject(item) ? liftMedia(lift, [media, item], context) : item,
  ]);
  return { ...response, content: objectFromEntries(lifted) };
}

/** Lifts the inline schemas of shared error responses into component schemas. */
export function liftErrorResponses(doc: JsonObject, operations: readonly JsonObject[]): Lifted {
  const components = getObject(doc, 'components') ?? {};
  const responses = getObject(components, 'responses') ?? {};
  const classes = responseClasses(operations);
  const schemas = getObject(components, 'schemas') ?? {};
  const taken = new Set(Object.keys(schemas).map(asciiFold));
  const context: LiftContext = { taken, schemas: [], lifted: [], claims: new Map() };
  const liftable = (name: string): Liftable | undefined => {
    const response = getObject(responses, name);
    const content = response === undefined ? undefined : getObject(response, 'content');
    const errorsOnly = classes.get(name)?.has('success') === false;
    return response === undefined || content === undefined || !errorsOnly ? undefined : { response, content };
  };
  const lifted = sortCodePoint(Object.keys(responses)).flatMap((name): [string, Json][] => {
    const found = liftable(name);
    return found === undefined ? [] : [[name, liftResponse(name, found, context)]];
  });
  if (lifted.length === 0) return { doc, lifted: [], changes: [] };
  const sources = new Map<string, string>();
  for (const item of context.lifted)
    if (!sources.has(item.model))
      sources.set(
        item.model,
        formatPointer(['components', 'responses', item.response, 'content', item.media, 'schema']),
      );
  const uniqueChanges = [...sources].map(([name, source]): PlannedChange => ({ type: 'promotion', name, source }));
  return {
    doc: {
      ...doc,
      components: {
        ...components,
        responses: { ...responses, ...objectFromEntries(lifted) },
        schemas: { ...schemas, ...objectFromEntries(context.schemas) },
      },
    },
    lifted: context.lifted,
    changes: uniqueChanges,
  };
}
