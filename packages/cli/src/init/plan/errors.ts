/**
 * Shared error responses (AD §8.4 rule 4, §4.1 `examples/`): a `components/responses` entry used only in error
 * positions whose content schemas are inline is lifted before placement. Each inline schema becomes a component named
 * after the response (one per distinct schema; the media type is appended when they differ), which placement then
 * treats as an error model; its Example Objects are marked as standard examples, which go to `examples/<Model>.yaml`.
 */
import type { PlannedChange } from '../../compare/index.ts';
import { pascalCase } from '../../layout/index.ts';
import { asciiFold } from '../../store/index.ts';
import {
  canonicalJson,
  childPointer,
  getObject,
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
  return status === 'default' && statuses.some((other) => /^2/.test(other));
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

function inlineSchemas(response: JsonObject): [string, JsonObject][] {
  return Object.entries(getObject(response, 'content') ?? {}).flatMap(([media, item]): [string, JsonObject][] => {
    const schema = isJsonObject(item) ? getObject(item, 'schema') : undefined;
    return schema === undefined || refOf(schema) !== undefined ? [] : [[media, schema]];
  });
}

function modelName(base: string, taken: Set<string>): string {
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
    Object.entries(examples).map(([name, example]) => [name, isJsonObject(example) ? { ...example, [SHARED_EXAMPLE_MARKER]: model } : example]),
  );
  return { ...media, examples: marked };
}

interface LiftContext {
  readonly taken: Set<string>;
  readonly schemas: [string, Json][];
  readonly lifted: LiftedResponse[];
}

function liftResponse(name: string, response: JsonObject, context: LiftContext): JsonObject {
  const inline = inlineSchemas(response);
  const distinct = new Set(inline.map(([, schema]) => canonicalJson(schema))).size;
  const byText = new Map<string, string>();
  const content = Object.entries(getObject(response, 'content') ?? {}).map(([media, item]): [string, Json] => {
    const schema = isJsonObject(item) ? getObject(item, 'schema') : undefined;
    if (!isJsonObject(item) || schema === undefined || refOf(schema) !== undefined) return [media, item];
    const text = canonicalJson(schema);
    const base = pascalCase(name) + (distinct > 1 ? pascalCase(media) : '');
    const model = byText.get(text) ?? modelName(base || 'Error', context.taken);
    if (!byText.has(text)) context.schemas.push([model, schema]);
    byText.set(text, model);
    context.lifted.push({ response: name, media, model });
    return [media, markExamples({ ...item, schema: { $ref: schemaRef(model) } }, model)];
  });
  return { ...response, content: objectFromEntries(content) };
}

/** Lifts the inline schemas of shared error responses into component schemas. */
export function liftErrorResponses(doc: JsonObject, operations: readonly JsonObject[]): Lifted {
  const components = getObject(doc, 'components') ?? {};
  const responses = getObject(components, 'responses') ?? {};
  const classes = responseClasses(operations);
  const schemas = getObject(components, 'schemas') ?? {};
  const context: LiftContext = { taken: new Set(Object.keys(schemas).map(asciiFold)), schemas: [], lifted: [] };
  const lifted = sortCodePoint(Object.keys(responses)).flatMap((name): [string, Json][] => {
    const response = getObject(responses, name);
    const used = classes.get(name);
    const errorsOnly = used !== undefined && !used.has('success');
    if (response === undefined || !errorsOnly || inlineSchemas(response).length === 0) return [];
    return [[name, liftResponse(name, response, context)]];
  });
  if (lifted.length === 0) return { doc, lifted: [], changes: [] };
  const changes = context.lifted.map((item): PlannedChange => ({
    type: 'promotion',
    name: item.model,
    source: childPointer(childPointer(childPointer(childPointer('/components/responses', item.response), 'content'), item.media), 'schema'),
  }));
  const uniqueChanges = [...new Map(changes.map((change) => [canonicalJson({ ...change, source: '' }), change])).values()];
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

