/**
 * Typed planned changes (AD §8.6, §11.4 gate modes): what a writer declares it changed on purpose, so that the
 * equality gate can apply it to the "before" side and then require equal models. Changes the effective model sees are
 * applied to the before document (conversions, generated `operationId`s, operation and scheme renames); changes it
 * cannot see because dereferencing hides names are applied to the name facts (copies, schema renames, promotions,
 * extractions, demotions, inference, planned removals). Relocations change no fact at all.
 */
import { OPAQUE } from '../oas/index.ts';
import { removeNode, updateNode } from '../paths/index.ts';
import { getProp, isJsonArray, isJsonObject, objectFromEntries, type Json, type JsonObject } from '../util/index.ts';

export type ComponentKind =
  | 'schemas'
  | 'parameters'
  | 'requestBodies'
  | 'responses'
  | 'headers'
  | 'examples'
  | 'links'
  | 'callbacks'
  | 'pathItems'
  | 'securitySchemes';

export type PlannedChange =
  /** A conversion (C30-xx, C32-xx, `ref-sibling-drop`, `preserve`): the before node at `pointer` becomes `value` (absent: removed) */
  | { readonly type: 'conversion'; readonly rule: string; readonly pointer: string; readonly value?: Json }
  /** A node moved between files (no model effect) */
  | { readonly type: 'relocation'; readonly from: string; readonly to: string }
  /** A component copied into its users (isolated mode): its name is replaced by the copies' names */
  | { readonly type: 'copy'; readonly component: string; readonly copies: readonly string[] }
  | {
      readonly type: 'rename';
      readonly kind: 'schema' | 'scheme' | 'operation';
      readonly from: string;
      readonly to: string;
    }
  /** A non-component target or `$defs` entry made a named schema */
  | { readonly type: 'promotion'; readonly name: string; readonly source: string }
  /** A large inline object extracted into a named schema */
  | { readonly type: 'extraction'; readonly name: string; readonly source: string }
  /** A component inlined into its only user without a public name */
  | { readonly type: 'demotion'; readonly component: string }
  /** Base schemas and views inferred (their names are new) */
  | { readonly type: 'inference'; readonly names: readonly string[] }
  /** An `operationId` generated for the operation at `route` (`GET /orders/{id}`) */
  | { readonly type: 'generated-operation-id'; readonly route: string; readonly operationId: string }
  /** An unused component dropped (`--drop-unused`) */
  | { readonly type: 'removal'; readonly kind: ComponentKind; readonly component: string };

/** Why a planned change could not be applied. */
export interface PlannedProblem {
  readonly change: PlannedChange;
  readonly problem: 'not-applicable' | 'not-allowed';
}

export interface NameFacts {
  readonly schemas: Set<string>;
  readonly schemes: Set<string>;
  /** Unused component keys (`schemas/A`, `parameters/p`) that are expected to be gone */
  readonly removed: Set<string>;
}

const METHODS = /^(get|put|post|delete|options|head|patch|trace)$/;

type OperationEdit = (operation: JsonObject, route: string) => JsonObject;

function routeText(method: string, path: string): string {
  return `${method.toUpperCase()} ${path.replaceAll(/\{[^}]*\}/g, '{}')}`;
}

function editPathItem(item: Json, path: string, edit: OperationEdit): Json {
  if (!isJsonObject(item)) return item;
  return objectFromEntries(
    Object.entries(item).map(([method, operation]) => [
      method,
      METHODS.test(method) && isJsonObject(operation) ? edit(operation, routeText(method, path)) : operation,
    ]),
  );
}

function editKind(doc: JsonObject, kind: 'paths' | 'webhooks', edit: OperationEdit): JsonObject {
  const items = getProp(doc, kind);
  if (!isJsonObject(items)) return doc;
  const edited = objectFromEntries(Object.entries(items).map(([path, item]) => [path, editPathItem(item, path, edit)]));
  return objectFromEntries(Object.entries(doc).map(([key, value]) => [key, key === kind ? edited : value]));
}

/** The document with every operation under `paths` and `webhooks` edited (a webhook's route is `POST <name>`). */
function editOperations(doc: JsonObject, edit: OperationEdit): JsonObject {
  return editKind(editKind(doc, 'paths', edit), 'webhooks', edit);
}

function withMember(object: JsonObject, key: string, value: Json): JsonObject {
  return objectFromEntries([...Object.entries(object).filter(([name]) => name !== key), [key, value]]);
}

function renameKeys(object: Json, from: string, to: string): Json {
  if (!isJsonObject(object)) return object;
  return objectFromEntries(Object.entries(object).map(([key, value]) => [key === from ? to : key, value]));
}

function renameRequirements(list: Json | undefined, from: string, to: string): Json | undefined {
  return isJsonArray(list) ? list.map((requirement) => renameKeys(requirement, from, to)) : list;
}

function renameScheme(doc: JsonObject, from: string, to: string): JsonObject {
  const components = getProp(doc, 'components');
  const schemes = isJsonObject(components) ? getProp(components, 'securitySchemes') : undefined;
  const withComponents =
    isJsonObject(components) && schemes !== undefined
      ? withMember(doc, 'components', withMember(components, 'securitySchemes', renameKeys(schemes, from, to)))
      : doc;
  const security = renameRequirements(getProp(withComponents, 'security'), from, to);
  const root = security === undefined ? withComponents : withMember(withComponents, 'security', security);
  return editOperations(root, (operation) => {
    const own = renameRequirements(getProp(operation, 'security'), from, to);
    return own === undefined ? operation : withMember(operation, 'security', own);
  });
}

/** Renames an `operationId` in operations and in links (deep, outside example values). */
function renameOperationIds(value: Json, from: string, to: string, key = ''): Json {
  if (key === 'value' || key === 'example' || key === 'examples') return value;
  if (isJsonArray(value)) return value.map((item) => renameOperationIds(item, from, to));
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).map(([name, item]) => [
      name,
      name === 'operationId' && item === from ? to : renameOperationIds(item, from, to, name),
    ]),
  );
}

type DocResult = { readonly doc: JsonObject } | { readonly problem: PlannedProblem['problem'] };

function convert(doc: JsonObject, change: Extract<PlannedChange, { type: 'conversion' }>): DocResult {
  const target = { root: doc, context: OPAQUE, path: change.pointer };
  const result = change.value === undefined ? removeNode(target) : updateNode(target, change.value);
  return result.ok && isJsonObject(result.value) ? { doc: result.value } : { problem: 'not-applicable' };
}

function generateOperationId(
  doc: JsonObject,
  change: Extract<PlannedChange, { type: 'generated-operation-id' }>,
): DocResult {
  const space = change.route.indexOf(' ');
  const wanted = routeText(change.route.slice(0, space), change.route.slice(space + 1));
  let found = false;
  const edited = editOperations(doc, (operation, route) => {
    if (route !== wanted) return operation;
    found = true;
    return withMember(operation, 'operationId', change.operationId);
  });
  return found ? { doc: edited } : { problem: 'not-applicable' };
}

/** Applies the planned changes the model sees to the before document. */
export function applyToDocument(
  doc: JsonObject,
  planned: readonly PlannedChange[],
): { readonly doc: JsonObject; readonly problems: readonly PlannedProblem[] } {
  let current = doc;
  const problems: PlannedProblem[] = [];
  for (const change of planned) {
    const result = documentChange(current, change);
    if ('problem' in result) problems.push({ change, problem: result.problem });
    else current = result.doc;
  }
  return { doc: current, problems };
}

function documentChange(doc: JsonObject, change: PlannedChange): DocResult {
  if (change.type === 'conversion') return convert(doc, change);
  if (change.type === 'generated-operation-id') return generateOperationId(doc, change);
  if (change.type === 'rename' && change.kind === 'scheme') return { doc: renameScheme(doc, change.from, change.to) };
  if (change.type === 'rename' && change.kind === 'operation')
    return {
      doc: objectFromEntries(
        Object.entries(doc).map(([key, value]) => [key, renameOperationIds(value, change.from, change.to, key)]),
      ),
    };
  return { doc };
}

function rename(set: Set<string>, from: string, to: string): boolean {
  if (!set.delete(from)) return false;
  set.add(to);
  return true;
}

/** Applies the planned changes the name facts see; returns the changes that named something absent. */
export function applyToFacts(facts: NameFacts, planned: readonly PlannedChange[]): readonly PlannedProblem[] {
  const problems: PlannedProblem[] = [];
  const fail = (change: PlannedChange): void => {
    problems.push({ change, problem: 'not-applicable' });
  };
  for (const change of planned) {
    if (!factChange(facts, change)) fail(change);
  }
  return problems;
}

function addedNames(change: PlannedChange): readonly string[] {
  if (change.type === 'inference') return change.names;
  if (change.type === 'copy') return change.copies;
  return change.type === 'promotion' || change.type === 'extraction' ? [change.name] : [];
}

function nameChange(facts: NameFacts, change: PlannedChange): boolean {
  let applies = true;
  if (change.type === 'copy' || change.type === 'demotion') applies = facts.schemas.delete(change.component);
  if (change.type === 'rename' && change.kind === 'schema') applies = rename(facts.schemas, change.from, change.to);
  for (const name of addedNames(change)) facts.schemas.add(name);
  return applies;
}

function factChange(facts: NameFacts, change: PlannedChange): boolean {
  if (change.type !== 'removal') return nameChange(facts, change);
  facts.removed.add(`${change.kind}/${change.component}`);
  if (change.kind === 'schemas') facts.schemas.delete(change.component);
  if (change.kind === 'securitySchemes') facts.schemes.delete(change.component);
  return true;
}
