import { isSchemaContext, object } from '../../oas/index.ts';
import { pascalCase, singularWord } from '../../layout/index.ts';
import { asciiFold } from '../../store/index.ts';
import {
  canonicalJson,
  deepEqual,
  getObject,
  getProp,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  pushTo,
  codePointCompare,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { InitStop, initFinding } from '../findings.ts';
import type { EntityDecision, EntityDecisions } from '../entity-catalog.ts';
import type { PlannedEndpoint } from './endpoints.ts';
import { buildSchemaGraph } from './graph.ts';
import { schemaRef, segmentsOf } from './refs.ts';
import { SCHEMA, eachSchema, transformObject } from './walk.ts';

const OPERATION = object('Operation');
const PAYLOAD = /^\/(?:requestBody|responses\/2\d\d)\/content\/[^/]+\/schema(?:\/|$)/;
const MINIMUM = new Set(['minLength', 'minimum', 'minItems']);
const MAXIMUM = new Set(['maxLength', 'maximum', 'maxItems']);
type NonEmpty<T> = readonly [T, ...T[]];

function groupBy<T, K>(values: readonly T[], key: (value: T) => K): Map<K, NonEmpty<T>> {
  const groups = new Map<K, [T, ...T[]]>();
  for (const value of values) pushTo(groups, key(value), value);
  return groups;
}

const COMMON_KEYWORDS = new Set(['type', 'enum', 'format', 'pattern', ...MINIMUM, ...MAXIMUM]);

/** An object schema with only plain keywords; its `properties` are always present. */
interface PlainSchema extends JsonObject {
  readonly properties: JsonObject;
}

interface Site {
  readonly endpoint: PlannedEndpoint;
  readonly pointer: string;
  readonly schema: PlainSchema;
  readonly entity: string;
  readonly component?: string;
  readonly explicit?: boolean;
  readonly operations?: ReadonlySet<string>;
  readonly aliases?: EntityDecision['aliases'];
}

interface Candidate {
  readonly site: Site;
  readonly base: string;
  readonly schema: JsonObject;
  /** The entity's own fields, as supplied */
  readonly stored: JsonObject;
}

export interface EntityPlacement {
  readonly operationId: string;
  readonly pointer: string;
  readonly entity: string;
  readonly base?: string;
  readonly view?: string;
  readonly reason: 'entity' | 'common-base' | 'shared-fields' | 'incompatible';
}

function plainObject(schema: JsonObject): schema is PlainSchema {
  const allowed = new Set([
    'type',
    'properties',
    'required',
    'description',
    'examples',
    'title',
    'deprecated',
    'x-postgresql-table',
  ]);
  return (
    schema['type'] === 'object' &&
    getObject(schema, 'properties') !== undefined &&
    Object.keys(schema).every((key) => allowed.has(key))
  );
}

function insideBound(key: string, base: Json, value: Json | undefined): boolean {
  if (typeof base !== 'number' || typeof value !== 'number') return false;
  if (MINIMUM.has(key)) return value >= base;
  return MAXIMUM.has(key) && value <= base;
}

function includesEnum(base: Json, value: Json): boolean {
  if (!isJsonArray(base) || !isJsonArray(value)) return false;
  return deepEqual(
    base.filter((item) => value.some((entry) => deepEqual(item, entry))),
    value,
  );
}

function intersectionIncludes(key: string, base: Json, value: Json | undefined): boolean {
  if (value === undefined) return false;
  if (deepEqual(base, value)) return true;
  if (key === 'items') return fieldDifference(base, value) !== undefined;
  if (key === 'type' && isJsonArray(base)) return base.includes(value);
  if (key === 'enum') return includesEnum(base, value);
  return insideBound(key, base, value);
}

/** Omit a constraint only when the conjunction of the base and the residual is exactly the original. */
function fieldDifference(base: Json, wire: Json): JsonObject | undefined {
  // The same schema (also the same boolean schema or reference) leaves nothing to add.
  if (deepEqual(base, wire)) return {};
  if (!isJsonObject(base) || !isJsonObject(wire) || Object.hasOwn(wire, '$ref')) return undefined;
  if (!Object.entries(base).every(([key, value]) => intersectionIncludes(key, value, wire[key]))) return undefined;
  return objectFromEntries(
    Object.entries(wire).filter(([key, value]) => {
      const shared = base[key];
      return shared === undefined || !deepEqual(value, shared);
    }),
  );
}

function projectionFields(inherited: JsonObject, fields: JsonObject): JsonObject | undefined {
  const names = Object.keys(inherited);
  // The effective model preserves property order. New names follow the inherited prefix.
  if (!deepEqual(names, Object.keys(fields).slice(0, names.length))) return undefined;
  const properties = new Map<string, Json>();
  for (const [field, schema] of Object.entries(fields)) {
    const base = inherited[field];
    const remaining = base === undefined ? schema : fieldDifference(base, schema);
    if (remaining === undefined) return undefined;
    if (!isJsonObject(remaining) || Object.keys(remaining).length > 0) properties.set(field, remaining);
  }
  return objectFromEntries(properties);
}

function projection(name: string, base: PlainSchema, wire: PlainSchema): JsonObject | undefined {
  const properties = projectionFields(base.properties, wire.properties);
  if (properties === undefined) return undefined;
  return {
    $ref: schemaRef(name),
    ...objectFromEntries(Object.entries(wire).filter(([key]) => key !== 'type' && key !== 'properties')),
    ...(Object.keys(properties).length === 0 ? {} : { properties }),
  };
}

/**
 * Every field of a schema in its own order, an inherited one as what it adds to the common base (`{}` when nothing):
 * merged with the base after its own `properties`, the schema keeps its order wherever the inherited fields sit.
 */
function orderedFields(inherited: JsonObject, fields: JsonObject): JsonObject | undefined {
  if (!Object.keys(inherited).every((field) => Object.hasOwn(fields, field))) return undefined;
  const properties: [string, Json][] = [];
  for (const [field, schema] of Object.entries(fields)) {
    const base = getProp(inherited, field);
    const remaining = base === undefined ? schema : fieldDifference(base, schema);
    if (remaining === undefined) return undefined;
    properties.push([field, remaining]);
  }
  return objectFromEntries(properties);
}

/** A payload on a common base: its own `properties` (every field, in order), then the base, then its other keys. */
function baseProjection(name: string, base: PlainSchema, wire: PlainSchema): JsonObject | undefined {
  const properties = orderedFields(base.properties, wire.properties);
  if (properties === undefined) return undefined;
  return {
    properties,
    allOf: [{ $ref: schemaRef(name) }],
    ...objectFromEntries(Object.entries(wire).filter(([key]) => key !== 'type' && key !== 'properties')),
  };
}

interface EntityInput {
  readonly endpoints: readonly PlannedEndpoint[];
  readonly schemas: JsonObject;
  readonly entities: ReadonlySet<string>;
  readonly decisions: EntityDecisions;
  readonly infer: boolean;
}

function resourceName(value: string): string {
  return singularWord(value)
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}

function routeResources(endpoint: PlannedEndpoint): string[] {
  const path = segmentsOf(endpoint.pointer)[1] ?? '';
  const [resource = '', parent = ''] = path
    .split('/')
    .filter((part) => part !== '' && !part.startsWith('{'))
    .slice(-2)
    .toReversed()
    .map(resourceName);
  return [resource, resource + parent, parent + resource];
}

function entityKey(name: string): string {
  return name.toLowerCase().replace(/entity$/, '');
}

function inferredEntity(input: EntityInput, site: Omit<Site, 'entity'>): string | undefined {
  if (!input.infer) return undefined;
  const path = segmentsOf(site.pointer);
  const nested = resourceName(path[path.lastIndexOf('properties') + 1] ?? '');
  const namesInCatalog = [...input.entities];
  const scoped = namesInCatalog.filter((name) => nested === entityKey(name));
  const resources = new Set(routeResources(site.endpoint));
  const names = Object.keys(site.schema.properties);
  const possible = scoped.length > 0 ? scoped : namesInCatalog.filter((name) => resources.has(entityKey(name)));
  const matches = possible.filter((entity) => {
    const owned = getObject(getObject(input.schemas, entity) ?? {}, 'properties') ?? {};
    return names.filter((field) => Object.hasOwn(owned, field)).length >= 2;
  });
  return matches.length === 1 ? matches[0] : undefined;
}

function declaredEntity(input: EntityInput, decision: EntityDecision | undefined): string | undefined {
  const name = decision?.entity;
  if (name !== undefined && !input.entities.has(name))
    throw new InitStop([initFinding('IN-006', { template: 'invalid-option', actual: 'Unknown entity: ' + name })]);
  return name;
}

function locateCandidate(
  input: EntityInput,
  endpoint: PlannedEndpoint,
  schema: JsonObject,
  pointer: string,
): Site | undefined {
  const decision = input.decisions.get(endpoint.operationId)?.get(pointer);
  if (!PAYLOAD.test(pointer) || !plainObject(schema)) return undefined;
  const entity = declaredEntity(input, decision) ?? inferredEntity(input, { endpoint, pointer, schema });
  if (entity === undefined) return undefined;
  return { endpoint, pointer, schema, aliases: decision?.aliases, explicit: decision !== undefined, entity };
}

function candidates(input: EntityInput): Site[] {
  const result: Site[] = [];
  const unresolved = new Set(
    [...input.decisions].flatMap(([operation, positions]) =>
      [...positions.keys()].map((pointer) => operation + pointer),
    ),
  );
  for (const endpoint of input.endpoints)
    eachSchema(endpoint.operation, OPERATION, (schema, pointer) => {
      const candidate = locateCandidate(input, endpoint, schema, pointer);
      if (candidate === undefined) return;
      unresolved.delete(endpoint.operationId + pointer);
      result.push(candidate);
    });
  if (unresolved.size > 0)
    throw new InitStop([
      initFinding('IN-006', {
        template: 'invalid-option',
        actual: 'Unknown operation schema positions: ' + [...unresolved].join(', '),
      }),
    ]);
  return nonOverlapping(result);
}

function nonOverlapping(sites: Site[]): Site[] {
  const selected: Site[] = [];
  sites.sort(
    (a, b) => Number(b.explicit === true) - Number(a.explicit === true) || a.pointer.length - b.pointer.length,
  );
  for (const site of sites) {
    const overlaps = selected.some(
      (prior) =>
        prior.endpoint.operationId === site.endpoint.operationId &&
        (prior.pointer.startsWith(site.pointer + '/') || site.pointer.startsWith(prior.pointer + '/')),
    );
    if (!overlaps) selected.push(site);
    else if (site.explicit === true)
      throw new InitStop([
        initFinding('IN-006', {
          template: 'invalid-option',
          actual: 'Overlapping entity decisions: ' + siteKey(site),
        }),
      ]);
  }
  return selected;
}

function componentSites(input: EntityInput): Site[] {
  if (!input.infer) return [];
  const { reach } = buildSchemaGraph(
    input.schemas,
    input.endpoints.map(({ operationId, operation }) => ({ operationId, content: operation })),
  );
  return [...reach].flatMap(([component, operations]) => {
    const stem = component.replace(/(?:Base|View|Write)\d*$/, '');
    const entity = stem + 'Entity';
    // the first endpoint that reaches the component (the reach graph is built from these endpoints, in this order)
    const endpoint = input.endpoints.find(({ operationId }) => operations.has(operationId));
    const schema = getObject(input.schemas, component);
    if (!input.entities.has(entity) || endpoint === undefined || schema === undefined || !plainObject(schema))
      return [];
    return [{ component, operations, endpoint, pointer: '', schema, entity }];
  });
}

/**
 * The fields of the entity every site also has, wherever they sit, in the entity's order: each keeps the keywords the
 * entity and every site agree on, and only a field that keeps a `type` is shared.
 */
function sharedFields(owned: JsonObject, sites: readonly Site[]): JsonObject {
  const shared: [string, Json][] = [];
  for (const [name, field] of Object.entries(owned)) {
    const corresponding = sites.map((site) => getProp(site.schema.properties, name));
    if (!isJsonObject(field)) continue;
    const compatible = Object.entries(field).filter(
      ([key, value]) =>
        COMMON_KEYWORDS.has(key) &&
        corresponding.every((entry) => isJsonObject(entry) && intersectionIncludes(key, value, entry[key])),
    );
    if (compatible.some(([key]) => key === 'type')) shared.push([name, objectFromEntries(compatible)]);
  }
  return objectFromEntries(shared);
}

/**
 * The family of sites a common base is made for: sites are grouped by the first two fields they share with the entity
 * (in the entity's order); the family with the most explicitly mapped operations, then the most operations, then the
 * most shared fields wins, then the first family key in code-point order.
 */
function bestFamily(owned: JsonObject, sites: readonly Site[]): JsonObject | undefined {
  const families = groupBy(sites, (site) =>
    Object.keys(sharedFields(owned, [site]))
      .slice(0, 2)
      .join('/'),
  );
  const options = [...families]
    .map(([key, family]) => ({
      key,
      family,
      properties: sharedFields(owned, family),
      explicit: operationCount(family.filter((site) => site.explicit)),
    }))
    .filter(({ properties }) => Object.keys(properties).length >= 2)
    .sort(
      (a, b) =>
        b.explicit - a.explicit ||
        operationCount(b.family) - operationCount(a.family) ||
        Object.keys(b.properties).length - Object.keys(a.properties).length ||
        codePointCompare(a.key, b.key),
    );
  return options[0]?.properties;
}

/**
 * Move a compatible subset to a common base. The row stays flat and retains its original closure: its own `properties`
 * list every field in its order (an inherited one as what it adds, `{}` when nothing) before the base, so merging keeps
 * the row's order.
 */
function commonBase(
  schemas: Map<string, Json>,
  entity: string,
  sites: readonly Site[],
  names: Set<string>,
): { name: string; schema: PlainSchema; stored: JsonObject } | undefined {
  const base = schemas.get(entity);
  if (!isJsonObject(base)) return undefined;
  const permitted = new Set(['type', 'properties', 'additionalProperties', 'x-postgresql-table']);
  if (base['type'] !== 'object' || Object.keys(base).some((key) => !permitted.has(key))) return undefined;
  const owned = getObject(base, 'properties');
  if (owned === undefined) return undefined;
  const properties = bestFamily(owned, sites);
  if (properties === undefined) return undefined;
  const name = unique(entity.replace(/Entity$/, '') + 'Common', names);
  const schema = { type: 'object', properties };
  const residual = Object.entries(owned).map(([field, definition]): [string, Json] => {
    const shared = getProp(properties, field);
    if (shared === undefined) return [field, definition];
    const remains = fieldDifference(shared, definition);
    return [field, remains ?? definition];
  });
  schemas.set(name, schema);
  schemas.set(entity, {
    type: 'object',
    properties: objectFromEntries(residual),
    allOf: [{ $ref: schemaRef(name) }],
    ...(base['additionalProperties'] === false ? { additionalProperties: false } : {}),
    ...(base['x-postgresql-table'] === undefined ? {} : { 'x-postgresql-table': base['x-postgresql-table'] }),
  });
  return { name, schema, stored: owned };
}

function unique(base: string, names: Set<string>): string {
  let name = base;
  for (let suffix = 2; names.has(asciiFold(name)); suffix++) name = base + suffix;
  names.add(asciiFold(name));
  return name;
}

interface ReuseState {
  readonly models: Map<string, Json>;
  readonly names: Set<string>;
  readonly added: string[];
  readonly bases: Set<string>;
  readonly aliases: Map<string, string>;
}

function register(state: ReuseState, base: string, schema: Json): string {
  const name = unique(base, state.names);
  state.models.set(name, schema);
  state.added.push(name);
  return name;
}

function aliasModel(state: ReuseState, entity: string, alias: { column: string; name?: string }, source: Json): string {
  const { column, name } = alias;
  const key = entity + '/' + column;
  const previous = state.aliases.get(key);
  if (previous !== undefined) return previous;
  const component = register(state, name ?? entity.replace(/Entity$/, '') + pascalCase(column), source);
  state.aliases.set(key, component);
  const model = state.models.get(entity);
  if (isJsonObject(model))
    state.models.set(entity, {
      ...model,
      properties: { ...getObject(model, 'properties'), [column]: { $ref: schemaRef(component) } },
    });
  return component;
}

function arrayAlias(source: Json | undefined, target: Json | undefined): JsonObject | undefined {
  if (!isJsonObject(source) || source['type'] !== 'array' || target === undefined) return undefined;
  return fieldDifference(source, target);
}

/** An explicit wire alias may reuse the storage schema without evaluating other row fields. */
function reuseAliases(candidate: Candidate, state: ReuseState): Candidate {
  const { site, stored } = candidate;
  const fields = getObject(candidate.schema, 'properties');
  if (fields === undefined) return candidate;
  const wire = { ...fields };
  for (const [field, alias] of site.aliases ?? []) {
    const source = stored[alias.column] ?? null;
    const remainder = arrayAlias(source, wire[field]);
    if (remainder === undefined) continue;
    wire[field] = { $ref: schemaRef(aliasModel(state, site.entity, alias, source)), ...remainder };
  }
  return { ...candidate, schema: { ...candidate.schema, properties: wire } };
}

const FIELD_ANNOTATIONS = new Set(['description', 'title', 'examples']);
const FIELD_ASSERTIONS = new Set(['type', 'enum', 'minLength', 'maxLength', 'format', 'pattern']);

/** A string field whose assertions can be shared as a component, split from its annotations. */
function fieldParts(field: Json | undefined): { assertions: JsonObject; notes: JsonObject } | undefined {
  if (!isJsonObject(field) || field['type'] !== 'string') return undefined;
  const assertions = Object.entries(field).filter(([key]) => !FIELD_ANNOTATIONS.has(key));
  return assertions.length > 1 && assertions.every(([key]) => FIELD_ASSERTIONS.has(key))
    ? {
        assertions: objectFromEntries(assertions),
        notes: objectFromEntries(Object.entries(field).filter(([key]) => FIELD_ANNOTATIONS.has(key))),
      }
    : undefined;
}

interface WireFamily {
  readonly mapped: readonly Candidate[];
  readonly unmatched: readonly Site[];
  readonly register: (name: string, schema: JsonObject) => string;
}

/** A site that uses a shared field: its schema before this family's rewrites and the field's annotations. */
interface FieldUser {
  readonly site: Site;
  readonly schema: JsonObject;
  readonly notes: JsonObject;
}

function replaceField(body: JsonObject, notes: JsonObject, field: string, component: string): JsonObject {
  const fields = getObject(body, 'properties') ?? {};
  return { ...body, properties: { ...fields, [field]: { $ref: schemaRef(component), ...notes } } };
}

function updateField(
  rewritten: Map<string, JsonObject>,
  user: FieldUser,
  component: { field: string; name: string },
): void {
  const key = siteKey(user.site);
  const original = rewritten.get(key) ?? user.schema;
  rewritten.set(key, replaceField(original, user.notes, component.field, component.name));
}

/** Share whole wire field schemas when inheriting an object would reorder its properties. */
function shareWireFields(family: WireFamily): Map<string, JsonObject> {
  const rewritten = new Map<string, JsonObject>();
  const first = family.mapped[0];
  if (first === undefined || family.unmatched.length === 0) return rewritten;
  const originals = new Map([
    ...family.mapped.map(({ site, schema }) => [site, schema] as const),
    ...family.unmatched.map((site) => [site, site.schema] as const),
  ]);
  for (const [field, definition] of Object.entries(first.site.schema.properties)) {
    const assertions = fieldParts(definition)?.assertions;
    if (assertions === undefined) continue;
    const users = [...originals].flatMap(([site, schema]): FieldUser[] => {
      const parts = fieldParts(site.schema.properties[field]);
      return parts !== undefined && deepEqual(parts.assertions, assertions)
        ? [{ site, schema, notes: parts.notes }]
        : [];
    });
    if (!users.some(({ site }) => family.unmatched.includes(site))) continue;
    const name = family.register(first.site.entity.replace(/Entity$/, '') + pascalCase(field), assertions);
    for (const user of users) {
      updateField(rewritten, user, { field, name });
    }
  }
  return rewritten;
}

function operationCount(sites: readonly Site[]): number {
  return new Set(sites.flatMap((site) => [...(site.operations ?? [site.endpoint.operationId])])).size;
}

function withoutExamples(schema: JsonObject): { schema: JsonObject; examples: JsonObject } {
  const own = getObject(schema, 'properties') ?? {};
  const common = { ...schema };
  const examples = new Map<string, Json>();
  const fields = new Map<string, Json>();
  for (const [name, field] of Object.entries(own)) {
    if (!isJsonObject(field) || field['examples'] === undefined || Object.keys(field).length === 1) {
      fields.set(name, field);
      continue;
    }
    const { examples: values, ...rest } = field;
    fields.set(name, rest);
    examples.set(name, { examples: values });
  }
  if (examples.size > 0) common['properties'] = objectFromEntries(fields);
  return { schema: common, examples: objectFromEntries(examples) };
}

function groupKey(schema: JsonObject): string {
  const required = isJsonArray(schema['required']) ? sortCodePoint(schema['required'].map(String)) : null;
  const propertyOrders: [string, string[]][] = [];
  eachSchema(schema, SCHEMA, (node, pointer) => {
    const fields = getObject(node, 'properties');
    if (fields !== undefined) propertyOrders.push([pointer, Object.keys(fields)]);
  });
  return canonicalJson([{ ...schema, required }, sortCodePoint(propertyOrders, ([pointer]) => pointer)]);
}

function siteKey(site: Site): string {
  return site.component === undefined ? site.endpoint.operationId + site.pointer : '#' + site.component;
}

function projectSites(input: EntityInput, state: ReuseState, entity: string, family: readonly Site[]): Candidate[] {
  const base = getObject(input.schemas, entity) ?? {};
  const direct = plainObject(base) ? projected({ name: entity, schema: base, stored: base.properties }, family) : [];
  // Preserve the supplied entity when any direct projections already depend on its shape.
  if (direct.length > 0) return direct;
  const common = commonBase(state.models, entity, family, state.names);
  if (common === undefined) return [];
  state.bases.add(common.name);
  state.added.push(common.name);
  return projected(common, family, baseProjection);
}

function projected(
  base: { readonly name: string; readonly schema: PlainSchema; readonly stored: JsonObject },
  members: readonly Site[],
  project = projection,
): Candidate[] {
  return members.flatMap((site) => {
    const schema = project(base.name, base.schema, site.schema);
    return schema === undefined ? [] : [{ site, base: base.name, schema, stored: base.stored }];
  });
}

function replaceViews(
  state: ReuseState,
  group: NonEmpty<Candidate>,
  replacements: Map<string, JsonObject>,
): EntityPlacement[] {
  const [first] = group;
  const entityName = first.site.entity.replace(/Entity$/, '');
  const suffix = group.every(({ site }) => site.pointer.startsWith('/requestBody')) ? 'Write' : 'View';
  const view =
    operationCount(group.map(({ site }) => site)) > 1
      ? register(state, entityName + suffix, withoutExamples(first.schema).schema)
      : undefined;
  return group.map(({ site, base, schema }) => {
    const { examples } = withoutExamples(schema);
    const { operationId } = site.endpoint;
    const name = view ?? unique(pascalCase(operationId) + 'Projection', state.names);
    if (view === undefined) state.added.push(name);
    replacements.set(
      siteKey(site),
      view === undefined
        ? { 'x-aspec-schema': name, ...schema }
        : {
            $ref: schemaRef(view),
            ...(Object.keys(examples).length > 0 ? { properties: examples } : {}),
          },
    );
    return {
      operationId,
      pointer: site.pointer,
      entity: site.entity,
      base,
      ...(view === undefined ? {} : { view }),
      reason: base === site.entity ? 'entity' : 'common-base',
    };
  });
}

function sitesWithOnlySharedFields(sites: readonly Site[], mapped: readonly Candidate[]): Site[] {
  return sites.filter((site) => !mapped.some((candidate) => candidate.site === site));
}

function fallback(site: Site, shared: boolean): EntityPlacement {
  return {
    operationId: site.endpoint.operationId,
    pointer: site.pointer,
    entity: site.entity,
    reason: shared ? 'shared-fields' : 'incompatible',
  };
}

function updateComponents(
  state: ReuseState,
  mapped: readonly Candidate[],
  sites: readonly Site[],
  fields: ReadonlyMap<string, JsonObject>,
): void {
  for (const { site, schema } of mapped) {
    if (site.component !== undefined) state.models.set(site.component, schema);
  }
  for (const site of sitesWithOnlySharedFields(sites, mapped)) {
    const replacement = fields.get(siteKey(site));
    if (site.component !== undefined && replacement !== undefined) state.models.set(site.component, replacement);
  }
}

export function reuseEntities(input: EntityInput) {
  const sites = [...candidates(input), ...componentSites(input)];
  const state: ReuseState = {
    models: new Map(Object.entries(input.schemas)),
    names: new Set(Object.keys(input.schemas).map(asciiFold)),
    added: [],
    bases: new Set(input.entities),
    aliases: new Map(),
  };
  const possible: Candidate[] = [];
  const fields = new Map<string, JsonObject>();
  for (const [entity, family] of groupBy(sites, (site) => site.entity)) {
    const mapped = projectSites(input, state, entity, family);
    possible.push(...mapped);
    const unmatched = family.filter((site) => !mapped.some((item) => item.site === site));
    for (const [key, rewritten] of shareWireFields({
      mapped,
      unmatched,
      register: (name, value) => register(state, name, value),
    }))
      fields.set(key, rewritten);
  }
  const replacements = new Map(fields);
  const aliased = possible.map((item) =>
    reuseAliases(
      {
        ...item,
        schema: fields.get(siteKey(item.site)) ?? item.schema,
      },
      state,
    ),
  );
  updateComponents(state, aliased, sites, fields);
  const grouped = groupBy(
    aliased.filter(({ site }) => site.component === undefined),
    (item) => groupKey(withoutExamples(item.schema).schema),
  );
  const placement = [...grouped.values()].flatMap((group) => replaceViews(state, group, replacements));
  for (const site of sitesWithOnlySharedFields(sites, possible).filter((item) => item.component === undefined))
    placement.push(fallback(site, fields.has(siteKey(site))));
  const endpoints = input.endpoints.map((endpoint) => ({
    ...endpoint,
    operation: transformObject(endpoint.operation, OPERATION, (schema, context, pointer) =>
      isSchemaContext(context) ? (replacements.get(endpoint.operationId + pointer) ?? schema) : schema,
    ),
  }));
  return {
    endpoints,
    schemas: objectFromEntries(state.models),
    added: state.added,
    bases: state.bases,
    placement: placement.sort((a, b) => codePointCompare(a.operationId + a.pointer, b.operationId + b.pointer)),
  };
}
