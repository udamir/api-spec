import { pascalCase } from '../../layout/index.ts';
import { isSchemaContext, object, type Context } from '../../oas/index.ts';
import {
  canonicalJson,
  getArray,
  getObject,
  isJsonObject,
  type Json,
  objectFromEntries,
  pushTo,
  sha256,
  sortCodePoint,
  zip,
  type JsonObject,
} from '../../util/index.ts';
import { ANNOTATIONS } from '../convert/schema30.ts';
import { buildSchemaGraph, useClassAt, type EndpointContent } from './graph.ts';
import { componentName, schemaRef, segmentsOf } from './refs.ts';
import { isEnumShape, isSimpleShape } from './shapes.ts';
import { eachSchema, SCHEMA, transformObject } from './walk.ts';

const OPERATION = object('Operation');
const STRUCTURED = [
  'properties',
  'patternProperties',
  'items',
  'prefixItems',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'additionalProperties',
  'unevaluatedProperties',
  'contains',
];
const SCOPED = [
  '$id',
  '$schema',
  '$anchor',
  '$dynamicAnchor',
  '$dynamicRef',
  '$recursiveRef',
  '$recursiveAnchor',
  '$defs',
];

interface Owner {
  readonly name: string;
  readonly context: Context;
  readonly value: JsonObject;
  readonly operations: ReadonlySet<string>;
  readonly errorOnly?: boolean;
  readonly storage?: boolean;
}

interface Site {
  readonly owner: Owner;
  readonly pointer: string;
  readonly schema: JsonObject;
  readonly annotations: JsonObject;
}

function movable(node: JsonObject): boolean {
  return (
    !SCOPED.some((key) => Object.hasOwn(node, key)) &&
    (typeof node['$ref'] !== 'string' || componentName(node['$ref']) !== undefined)
  );
}

function fingerprint(schema: JsonObject): string | undefined {
  const shape: { pointer: string; order: string[] }[] = [];
  let safe = true;
  const normalized = transformObject(schema, SCHEMA, (node, context, pointer) => {
    if (!isSchemaContext(context)) return node;
    safe &&= movable(node);
    const properties = getObject(node, 'properties');
    if (properties !== undefined) shape.push({ pointer, order: Object.keys(properties) });
    const required = getArray(node, 'required');
    return required === undefined ? node : { ...node, required: sortCodePoint(required.map(String)) };
  });
  return safe ? canonicalJson([normalized, sortCodePoint(shape, (entry) => entry.pointer)]) : undefined;
}

function separateAnnotations(schema: JsonObject): { schema: JsonObject; annotations: JsonObject } {
  const shape: [string, Json][] = [];
  const annotations: [string, Json][] = [];
  for (const [key, value] of Object.entries(schema)) {
    if (ANNOTATIONS.has(key)) {
      annotations.push([key, value]);
      continue;
    }
    const split = splitChild(schema, key, value);
    shape.push([key, split?.schema ?? value]);
    if (split !== undefined && Object.keys(split.annotations).length > 0) annotations.push([key, split.annotations]);
  }
  return { schema: objectFromEntries(shape), annotations: objectFromEntries(annotations) };
}

function splitProperties(properties: JsonObject) {
  const entries = Object.entries(properties).map(
    ([name, value]) =>
      [name, isJsonObject(value) ? separateAnnotations(value) : { schema: value, annotations: {} }] as const,
  );
  return {
    schema: objectFromEntries(entries.map(([name, split]) => [name, split.schema])),
    annotations: objectFromEntries(
      entries.flatMap(([name, split]) =>
        Object.keys(split.annotations).length > 0 ? [[name, split.annotations]] : [],
      ),
    ),
  };
}

function splitChild(schema: JsonObject, key: string, value: Json) {
  if (!isJsonObject(value) || Object.hasOwn(schema, '$ref')) return undefined;
  if (key === 'properties') return splitProperties(value);
  if (
    key === 'items' &&
    !['prefixItems', 'contains', 'unevaluatedItems'].some((keyword) => Object.hasOwn(schema, keyword))
  )
    return separateAnnotations(value);
  return undefined;
}

function isErrorSite(owner: Owner, pointer: string): boolean {
  return owner.context === OPERATION && useClassAt(owner.value, pointer) === 'error';
}

function canAnnotate(site: Site): boolean {
  if (site.owner.errorOnly !== true && !isErrorSite(site.owner, site.pointer)) return true;
  return !['properties', 'items'].some((key) => Object.hasOwn(site.annotations, key));
}

const MARKER = 'x-aspec-schema';

function validationKeywords(schema: JsonObject): boolean {
  return Object.entries(schema).some(([key, value]) => {
    if (ANNOTATIONS.has(key) || key.startsWith('x-')) return false;
    if (key === 'properties' && isJsonObject(value)) {
      return Object.values(value).some((field) => !isJsonObject(field) || validationKeywords(field));
    }
    if (key === 'items' && isJsonObject(value)) return validationKeywords(value);
    return true;
  });
}

function isStructured(schema: JsonObject): boolean {
  if (!STRUCTURED.some((key) => Object.hasOwn(schema, key))) return false;
  const { $ref: _ref, ...siblings } = schema;
  return validationKeywords(siblings);
}

function siteShape(schema: JsonObject, overlay: boolean) {
  const { [MARKER]: marker, ...shape } = schema;
  const split = overlay ? separateAnnotations(shape) : { schema: shape, annotations: {} };
  return marker === undefined ? split : { ...split, annotations: { ...split.annotations, [MARKER]: marker } };
}

function guardedBranch(pointer: string, discriminators: readonly string[]): boolean {
  const parent = pointer.replace(/\/(?:anyOf|oneOf)\/\d+$/, '');
  return parent !== pointer && discriminators.includes(parent);
}

function eligible(owner: Owner, schema: JsonObject, pointer: string, overlay: boolean): boolean {
  if (owner.storage === true && pointer === '') return false;
  if (isStructured(schema)) return true;
  return !overlay && owner.context === SCHEMA && pointer === '' && (isEnumShape(schema) || isSimpleShape(schema));
}

function candidates(owner: Owner, groups: Map<string, Site[]>, overlay: boolean): void {
  if (overlay && owner.operations.size === 0) return;
  const scopes: string[] = [];
  const discriminators: string[] = [];

  eachSchema(owner.value, owner.context, (schema, pointer) => {
    if (!movable(schema)) scopes.push(pointer);
    if (scopes.some((scope) => pointer === scope || pointer.startsWith(scope + '/'))) return;
    if (getObject(schema, 'discriminator') !== undefined) discriminators.push(pointer);
    if (guardedBranch(pointer, discriminators) || !eligible(owner, schema, pointer, overlay)) return;
    const split = siteShape(schema, overlay);
    const site = { owner, pointer, ...split };
    if (!canAnnotate(site)) return;
    const key = fingerprint(split.schema);
    if (key !== undefined) pushTo(groups, key, site);
  });
}

/** One owner per endpoint, in the order of the endpoints. */
function operationOwners(endpoints: readonly EndpointContent[]): Owner[] {
  return endpoints.map(({ operationId, content }) => ({
    name: operationId,
    context: OPERATION,
    value: content,
    operations: new Set([operationId]),
  }));
}

function schemaOwners(schemas: JsonObject, endpoints: readonly EndpointContent[]): Owner[] {
  const { reach, classes, recursive } = buildSchemaGraph(schemas, endpoints);
  return Object.keys(schemas).flatMap((name) => {
    const value = getObject(schemas, name);
    if (value === undefined || recursive.has(name)) return [];
    const errorOnly = [...(classes.get(name) ?? [])].every((kind) => kind === 'error');
    return [
      {
        name,
        context: SCHEMA,
        value,
        errorOnly,
        operations: reach.get(name) ?? new Set<string>(),
        storage: Object.hasOwn(value, 'x-postgresql-table'),
      },
    ];
  });
}

function covered(site: Site, reserved: ReadonlyMap<Owner, Set<string>>): boolean {
  return [...(reserved.get(site.owner) ?? [])].some(
    (pointer) =>
      site.pointer === pointer || site.pointer.startsWith(pointer + '/') || pointer.startsWith(site.pointer + '/'),
  );
}

function operationCount(sites: readonly Site[]): number {
  return new Set(sites.flatMap(({ owner }) => [...owner.operations])).size;
}

function viewStem(site: Site): string {
  const fields = Object.keys(getObject(site.schema, 'properties') ?? {});
  const trail = segmentsOf(site.pointer);
  const position = trail.includes('requestBody') ? 'Request' : trail.includes('responses') ? 'Response' : '';
  const label = fields.length === 0 ? (trail.at(-1) ?? 'Payload') : fields.slice(0, 3).join(' ');
  const stem = pascalCase(label).slice(0, 60);
  return (/^[A-Z]/.test(stem) ? stem : 'Payload' + stem) + position + 'View';
}

function viewName(site: Site, key: string, names: Set<string>): string {
  const base = viewStem(site);
  let name = names.has(base.toLowerCase()) ? base + sha256(key).slice(0, 8) : base;
  while (names.has(name.toLowerCase())) name += 'X';
  names.add(name.toLowerCase());
  return name;
}

export type ViewOrigin =
  | { readonly operationId: string; readonly pointer: string }
  | { readonly component: string; readonly pointer: string };

interface Selection {
  readonly additions: Map<string, JsonObject>;
  readonly origins: Map<string, ViewOrigin>;
  readonly overlay: boolean;
  readonly bundle: boolean;
  readonly replacements: Map<Owner, Map<string, JsonObject>>;
  readonly reserved: Map<Owner, Set<string>>;
}

function reserve(picked: Selection, site: Site): void {
  const pointers = picked.reserved.get(site.owner) ?? new Set<string>();
  pointers.add(site.pointer);
  picked.reserved.set(site.owner, pointers);
}

function replace(picked: Selection, site: Site, schema: JsonObject): void {
  const replacements = picked.replacements.get(site.owner) ?? new Map<string, JsonObject>();
  replacements.set(site.pointer, schema);
  picked.replacements.set(site.owner, replacements);
  reserve(picked, site);
}

function isRoot(site: Site): boolean {
  return site.owner.context === SCHEMA && site.pointer === '';
}

function canReuseSingleOperation(root: Site | undefined, sites: readonly Site[], picked: Selection): boolean {
  if (root === undefined || picked.overlay) return false;
  if (picked.bundle || isEnumShape(root.schema) || isSimpleShape(root.schema)) return true;
  return sites.every((site) => isRoot(site) && site.owner.operations.size === 0);
}

/** Whether a list holds two or more items. */
function several<T>(list: readonly T[]): list is readonly [T, T, ...T[]] {
  return list.length >= 2;
}

function select(key: string, group: readonly Site[], picked: Selection, names: Set<string>): void {
  const sites = group.filter((site) => !covered(site, picked.reserved));
  if (!several(sites)) return;
  const root = sites.find((site) => isRoot(site) && Object.keys(site.annotations).length === 0);
  if (operationCount(sites) < 2 && !canReuseSingleOperation(root, sites, picked)) return;
  commitSelection({ key, sites, root, picked, names });
}

function commitSelection({
  key,
  sites,
  root,
  picked,
  names,
}: {
  key: string;
  sites: readonly [Site, Site, ...Site[]];
  root: Site | undefined;
  picked: Selection;
  names: Set<string>;
}): void {
  const first = root ?? sites[0];
  const name = root === undefined ? viewName(first, key, names) : root.owner.name;
  if (root === undefined) registerView(picked, name, first);
  for (const site of sites) {
    if (site !== root) replace(picked, site, { $ref: schemaRef(name), ...site.annotations });
  }
  // Descendants of a new view are already shared through the selected occurrences.
  reserve(picked, first);
}

function registerView(picked: Selection, name: string, site: Site): void {
  const { owner, pointer } = site;
  picked.additions.set(name, site.schema);
  picked.origins.set(
    name,
    owner.context === SCHEMA ? { component: owner.name, pointer } : { operationId: owner.name, pointer },
  );
}

function rewrite(owner: Owner, replacements: ReadonlyMap<string, JsonObject> | undefined): JsonObject {
  if (replacements === undefined) return owner.value;
  return transformObject(owner.value, owner.context, (node, context, pointer) =>
    isSchemaContext(context) ? (replacements.get(pointer) ?? node) : node,
  );
}

/** Select the largest reusable shapes first, then consider only the remaining physical copies. */
function extractOnce<T extends EndpointContent>(
  schemas: JsonObject,
  endpoints: readonly T[],
  mode: { overlay: boolean; bundle: boolean },
) {
  const operations = operationOwners(endpoints);
  const sources = [...operations, ...schemaOwners(schemas, endpoints)];
  const groups = new Map<string, Site[]>();
  for (const owner of sources) candidates(owner, groups, mode.overlay);
  const names = new Set(Object.keys(schemas).map((name) => name.toLowerCase()));
  const picked: Selection = {
    additions: new Map(),
    replacements: new Map(),
    reserved: new Map(),
    origins: new Map(),
    ...mode,
  };
  const repeats = [...groups].filter(([, group]) => group.length > 1);
  repeats.sort(([a], [b]) => b.length - a.length);
  for (const [key, sites] of repeats) select(key, sites, picked, names);
  const rewritten = (source: Owner) => rewrite(source, picked.replacements.get(source));
  const models = sources
    .filter((source) => source.context === SCHEMA)
    .map((source) => [source.name, rewritten(source)] as const);
  return {
    schemas: { ...schemas, ...objectFromEntries(models), ...objectFromEntries(picked.additions) },
    endpoints: zip(endpoints, operations).map(([endpoint, owner]) => ({ ...endpoint, content: rewritten(owner) })),
    origins: picked.origins,
    changed: picked.replacements.size > 0,
  };
}

export function extractSharedViews<T extends EndpointContent>(
  schemas: JsonObject,
  endpoints: readonly T[],
  options: { readonly exactOnly?: boolean } = {},
) {
  const origins = new Map<string, ViewOrigin>();
  let result = extractOnce(schemas, endpoints, { overlay: false, bundle: options.exactOnly === true });
  while (true) {
    for (const [name, origin] of result.origins) origins.set(name, origin);
    if (result.changed)
      result = extractOnce(result.schemas, result.endpoints, { overlay: false, bundle: options.exactOnly === true });
    else {
      if (options.exactOnly === true) break;
      result = extractOnce(result.schemas, result.endpoints, { overlay: true, bundle: false });
      if (!result.changed) break;
    }
  }
  return { schemas: result.schemas, endpoints: result.endpoints, origins, added: [...origins.keys()] };
}
