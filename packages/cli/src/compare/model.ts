/**
 * The normalized effective model of an OpenAPI document (AD §16.3, §8.6): operations keyed by route; path-level
 * `parameters` and `servers` pushed into operations (other path-level fields kept per path); non-schema components
 * resolved into their uses (Reference Object `summary`/`description` overriding); every schema reference dereferenced
 * (see `schema.ts`); canonical key order with protected sequences kept. `x-aspec-*` members are tree-only and ignored.
 * The same function serves a raw input document and an assembled tree.
 */
import { routeKey } from '../layout/index.ts';
import {
  HTTP_METHODS,
  ROOT_CONTEXTS,
  childContext,
  isSchemaContext,
  mapOf,
  object,
  type Context,
} from '../oas/index.ts';
import {
  canonicalJson,
  childPointer,
  codePointCompare,
  formatPointer,
  getAtPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { NodeFactory, type ModelEntry, type ModelNode } from './node.ts';
import { refId, schemaGraph, schemaRefs } from './refs.ts';
import { SchemaBuilder, type DiscriminatorFact, type RefSiblingConflict } from './schema.ts';

/** The effective security requirements of a scope (`root` or a route key), canonical strings sorted. */
export interface SecurityFact {
  readonly scope: string;
  readonly requirements: readonly string[];
}

export interface EffectiveModel {
  /** Operations by route key (`GET /orders/{}`, `webhook POST name`), in key order */
  readonly operations: ReadonlyMap<string, ModelNode>;
  /** `operationId` by route key */
  readonly operationIds: ReadonlyMap<string, string>;
  /** Everything outside `paths`, `webhooks` and `components`, plus path-level fields as `~paths` / `~webhooks` */
  readonly root: ModelNode;
  /** Security scheme definitions by name */
  readonly schemes: ReadonlyMap<string, ModelNode>;
  /** Unreferenced component schemas (`schemas/<name>`) and unused non-schema components (`<kind>/<name>`) */
  readonly unused: ReadonlyMap<string, ModelNode>;
  /** Component schema names and inline schema markers (`x-aspec-schema`), and security scheme names */
  readonly names: { readonly schemas: readonly string[]; readonly securitySchemes: readonly string[] };
  readonly discriminators: readonly DiscriminatorFact[];
  readonly security: readonly SecurityFact[];
  /** `$ref` siblings that overlap the target without a single-keyword intersection */
  readonly refSiblingConflicts: readonly RefSiblingConflict[];
}

export const NON_SCHEMA_COMPONENTS: Readonly<Record<string, Context>> = {
  parameters: object('Parameter'),
  requestBodies: object('RequestBody'),
  responses: object('Response'),
  headers: object('Header'),
  examples: object('Example'),
  links: object('Link'),
  callbacks: mapOf(object('PathItem')),
  pathItems: object('PathItem'),
};

const METHODS: ReadonlySet<string> = new Set(HTTP_METHODS);
const TREE_ONLY = (key: string): boolean => key.startsWith('x-aspec-');
const MAX_REFERENCE_HOPS = 64;

interface Site {
  readonly value: Json;
  readonly src: string;
}

/** Path-level parameters and servers pushed into the operations of a Path Item. */
interface Pushed {
  readonly parameters: readonly Site[];
  readonly servers?: Site;
}

/** `summary` and `description` of a Reference Object, the outermost winning. */
function collectOverrides(reference: Json, into: Map<string, Json>): void {
  for (const key of ['summary', 'description']) {
    const own = getAtPointer(reference, `/${key}`);
    if (own !== undefined && !into.has(key)) into.set(key, own);
  }
}

/** A parameter's identity (`in` and `name`) for path-level push-down. */
function parameterIdentity(site: Site): string {
  return canonicalJson([getAtPointer(site.value, '/in') ?? null, getAtPointer(site.value, '/name') ?? null]);
}

/** Security requirement object → canonical text (`A[s1,s2]+B[]`; `{}` for anonymous). */
export function requirementText(requirement: Json): string {
  if (!isJsonObject(requirement)) return canonicalJson(requirement);
  const names = sortCodePoint(Object.keys(requirement));
  if (names.length === 0) return '{}';
  return names
    .map((name) => {
      const scopes = getProp(requirement, name);
      return `${name}[${sortCodePoint(isJsonArray(scopes) ? scopes.map(String) : []).join(',')}]`;
    })
    .join('+');
}

class DocumentBuilder {
  readonly nodes = new NodeFactory();
  readonly schemas: SchemaBuilder;
  readonly usedComponents = new Set<string>();
  readonly #doc: JsonObject;

  constructor(doc: JsonObject) {
    this.#doc = doc;
    this.schemas = new SchemaBuilder({
      doc,
      graph: schemaGraph(doc, schemaRefs(doc, ROOT_CONTEXTS.openapi)),
      nodes: this.nodes,
    });
  }

  /** One step of a reference chain: the target site, or `undefined` when the reference does not resolve. */
  #follow(ref: string): Site | undefined {
    const id = refId(ref);
    const target = id === undefined ? undefined : getAtPointer(this.#doc, id);
    if (id === undefined || target === undefined) return undefined;
    this.usedComponents.add(id);
    return { value: target, src: id };
  }

  /** Follows a Reference Object chain; `summary` and `description` of the referring objects override the target's. */
  resolve(value: Json, src: string): Site {
    let current: Site = { value, src };
    const overrides = new Map<string, Json>();
    for (let hop = 0; hop < MAX_REFERENCE_HOPS; hop++) {
      const ref = getAtPointer(current.value, '/$ref');
      if (!isString(ref)) break;
      collectOverrides(current.value, overrides);
      const next = this.#follow(ref);
      if (next === undefined) return { value: { $unresolved: ref }, src };
      current = next;
    }
    const resolved = current.value;
    if (overrides.size === 0 || !isJsonObject(resolved)) return current;
    return { value: objectFromEntries([...Object.entries(resolved), ...overrides]), src: current.src };
  }

  /** A value in a context: schemas through the schema builder, references resolved, maps and lists by context. */
  value(value: Json, context: Context, src: string): ModelNode {
    if (isSchemaContext(context)) return this.schemas.schema(value, src);
    if (isJsonArray(value)) return this.#array(value, context, src);
    if (!isJsonObject(value) || context.kind === 'opaque' || context.kind === 'text' || context.kind === 'scalar')
      return this.nodes.leaf(value, src);
    if (context.kind === 'object') return this.#object(value, context, src);
    return this.nodes.map(this.#members(value, context, src), src, context.kind === 'ordered');
  }

  #array(value: readonly Json[], context: Context, src: string): ModelNode {
    const leaves = (): ModelNode[] => value.map((item, index) => this.nodes.leaf(item, childPointer(src, index)));
    if (context.kind === 'set') return this.nodes.set(leaves(), src);
    if (context.kind === 'sequence') return this.nodes.seq(leaves(), src);
    if (context.kind !== 'list') return this.nodes.leaf(value, src);
    if (context.of.kind === 'object' && context.of.type === 'Parameter')
      return this.parameters(this.sites(value, src), src);
    return this.nodes.seq(
      value.map((item, index) => {
        const site = this.#site(context, index, { value: item, src: childPointer(src, index) });
        return this.value(site.value, childContext(context, index, {}), site.src);
      }),
      src,
    );
  }

  /** A child site with its reference resolved when the context makes it a Reference Object. */
  #site(context: Context, key: string | number, site: Site): Site {
    const own = childContext(context, key, site.value);
    return own.kind === 'object' && own.type === 'Reference' ? this.resolve(site.value, site.src) : site;
  }

  #members(value: JsonObject, context: Context, src: string): ModelEntry[] {
    return Object.entries(value)
      .filter(([key]) => !TREE_ONLY(key))
      .map(([key, item]) => {
        const site = this.#site(context, key, { value: item, src: childPointer(src, key) });
        return [key, this.value(site.value, childContext(context, key, {}), site.src)];
      });
  }

  #object(value: JsonObject, context: Context & { kind: 'object' }, src: string): ModelNode {
    if (context.type === 'PathItem') return this.pathItem(value, src);
    if (context.type === 'Operation' || context.type === 'Endpoint')
      return this.operation(value, src, { parameters: [] });
    const own = context.type === 'Link' ? this.#link(value) : value;
    return this.nodes.map(this.#members(own, context, src), src);
  }

  /** A Link `operationRef` to an operation of the document becomes that operation's `operationId`. */
  #link(link: JsonObject): JsonObject {
    const operationRef = getProp(link, 'operationRef');
    const id = isString(operationRef) ? refId(operationRef) : undefined;
    const operationId = id === undefined ? undefined : getAtPointer(this.#doc, `${id}/operationId`);
    if (!isString(operationId) || getProp(link, 'operationId') !== undefined) return link;
    return objectFromEntries([
      ...Object.entries(link).filter(([key]) => key !== 'operationRef'),
      ['operationId', operationId],
    ]);
  }

  sites(list: Json | undefined, src: string): Site[] {
    return isJsonArray(list) ? list.map((item, index) => this.resolve(item, childPointer(src, index))) : [];
  }

  /** Parameters as a set keyed by identity. */
  parameters(sites: readonly Site[], src: string): ModelNode {
    return this.nodes.set(
      sites.map((site) => this.value(site.value, object('Parameter'), site.src)),
      src,
    );
  }

  /** An operation with path-level parameters (not overridden by `in` and `name`) and servers pushed down. */
  operation(operation: JsonObject, src: string, pushed: Pushed): ModelNode {
    const own = this.sites(getProp(operation, 'parameters'), childPointer(src, 'parameters'));
    const declared = new Set(own.map(parameterIdentity));
    const parameters = [...own, ...pushed.parameters.filter((site) => !declared.has(parameterIdentity(site)))];
    const ownServers = getProp(operation, 'servers');
    const servers =
      ownServers === undefined ? pushed.servers : { value: ownServers, src: childPointer(src, 'servers') };
    const rest = objectFromEntries(
      Object.entries(operation).filter(([key]) => key !== 'parameters' && key !== 'servers'),
    );
    const entries = this.#members(rest, object('Operation'), src);
    if (parameters.length > 0 || getProp(operation, 'parameters') !== undefined)
      entries.push(['parameters', this.parameters(parameters, childPointer(src, 'parameters'))]);
    if (servers !== undefined)
      entries.push([
        'servers',
        this.value(servers.value, childContext(object('Operation'), 'servers', []), servers.src),
      ]);
    return this.nodes.map(entries, src);
  }

  /** A Path Item (inside callbacks or components): operations with path-level fields pushed down. */
  pathItem(item: JsonObject, src: string): ModelNode {
    const pushed = this.pushed(item, src);
    const hasOperations = Object.keys(item).some((key) => METHODS.has(key));
    const entries: ModelEntry[] = Object.entries(item)
      .filter(([key]) => !TREE_ONLY(key) && !(hasOperations && (key === 'parameters' || key === 'servers')))
      .map(([key, value]) => [key, this.#pathMember(key, value, { src, pushed })]);
    return this.nodes.map(entries, src);
  }

  #pathMember(
    key: string,
    value: Json,
    at: { readonly src: string; readonly pushed: ReturnType<DocumentBuilder['pushed']> },
  ): ModelNode {
    const src = childPointer(at.src, key);
    if (METHODS.has(key) && isJsonObject(value)) return this.operation(value, src, at.pushed);
    return this.value(value, childContext(object('PathItem'), key, {}), src);
  }

  pushed(item: JsonObject, src: string): Pushed {
    const servers = getProp(item, 'servers');
    return {
      parameters: this.sites(getProp(item, 'parameters'), childPointer(src, 'parameters')),
      ...(servers === undefined ? {} : { servers: { value: servers, src: childPointer(src, 'servers') } }),
    };
  }
}

interface Collected {
  readonly operations: Map<string, ModelNode>;
  readonly operationIds: Map<string, string>;
  readonly security: SecurityFact[];
  readonly info: ModelEntry[];
}

function routeOf(kind: 'paths' | 'webhooks', method: string, key: string): string {
  return kind === 'paths'
    ? routeKey({ kind: 'path', method: method.toUpperCase(), path: key })
    : routeKey({ kind: 'webhook', method: method.toUpperCase(), name: key });
}

/** A Path Item of `paths`/`webhooks`, its own `$ref` resolved with siblings winning. */
function pathItemSite(builder: DocumentBuilder, value: Json, src: string): Site {
  if (!isJsonObject(value) || !isString(getProp(value, '$ref'))) return { value, src };
  const target = builder.resolve(objectFromEntries([['$ref', getProp(value, '$ref') ?? null]]), src);
  const siblings = Object.entries(value).filter(([key]) => key !== '$ref');
  return {
    value: isJsonObject(target.value)
      ? objectFromEntries([...Object.entries(target.value), ...siblings])
      : target.value,
    src: target.src,
  };
}

const PATH_ONLY: ReadonlySet<string> = new Set(['parameters', 'servers', '$ref']);

interface PathScope {
  readonly kind: 'paths' | 'webhooks';
  readonly key: string;
  readonly rootSecurity: Json | undefined;
}

function recordOperation(
  builder: DocumentBuilder,
  at: PathScope & { readonly method: string; readonly site: Site; readonly pushed: Pushed },
  into: Collected,
): void {
  const { site } = at;
  const operation = isJsonObject(site.value) ? site.value : {};
  const route = routeOf(at.kind, at.method, at.key);
  into.operations.set(route, builder.operation(operation, site.src, at.pushed));
  const operationId = getProp(operation, 'operationId');
  if (isString(operationId)) into.operationIds.set(route, operationId);
  const security = getProp(operation, 'security') ?? at.rootSecurity;
  into.security.push({
    scope: route,
    requirements: sortCodePoint((isJsonArray(security) ? security : []).map(requirementText)),
  });
}

/** One Path Item: its operations recorded, its other fields returned as the path's info node. */
function collectPathItem(builder: DocumentBuilder, scope: PathScope, raw: Json, into: Collected): ModelEntry[] {
  const site = pathItemSite(builder, raw, formatPointer([scope.kind, scope.key]));
  if (!isJsonObject(site.value)) return [];
  const pushed = builder.pushed(site.value, site.src);
  const rest: ModelEntry[] = [];
  for (const [member, value] of Object.entries(site.value)) {
    if (TREE_ONLY(member) || PATH_ONLY.has(member)) continue;
    const memberSite = { value, src: childPointer(site.src, member) };
    if (METHODS.has(member) && isJsonObject(value))
      recordOperation(builder, { ...scope, method: member, site: memberSite, pushed }, into);
    else rest.push([member, builder.value(value, childContext(object('PathItem'), member, {}), memberSite.src)]);
  }
  return rest.length === 0 ? [] : [[scope.key, builder.nodes.map(rest, site.src)]];
}

function collectOperations(
  builder: DocumentBuilder,
  doc: JsonObject,
  kind: 'paths' | 'webhooks',
  into: Collected,
): void {
  const container = getProp(doc, kind);
  const entries = isJsonObject(container) ? sortCodePoint(Object.entries(container), ([key]) => key) : [];
  const rootSecurity = getProp(doc, 'security');
  const info = entries
    .filter(([key]) => !key.startsWith('x-'))
    .flatMap(([key, raw]) => collectPathItem(builder, { kind, key, rootSecurity }, raw, into));
  if (info.length > 0) into.info.push([`~${kind}`, builder.nodes.map(info, `/${kind}`)]);
}

function markerNames(doc: JsonObject): string[] {
  const names = new Set<string>();
  const visit = (value: Json): void => {
    if (isJsonArray(value)) value.forEach(visit);
    if (!isJsonObject(value)) return;
    const marker = getProp(value, 'x-aspec-schema');
    if (isString(marker)) names.add(marker);
    Object.values(value).forEach(visit);
  };
  visit(doc);
  return [...names];
}

function components(doc: JsonObject, kind: string): JsonObject {
  const value = getAtPointer(doc, formatPointer(['components', kind]));
  return isJsonObject(value) ? value : {};
}

function unusedComponents(builder: DocumentBuilder, doc: JsonObject): Map<string, ModelNode> {
  const unused = new Map<string, ModelNode>();
  const usedSchemas = new Set(
    [...builder.schemas.usedIds].map((id) => /^\/components\/schemas\/[^/]+/.exec(id)?.[0] ?? id),
  );
  for (const name of sortCodePoint(Object.keys(components(doc, 'schemas')))) {
    const id = formatPointer(['components', 'schemas', name]);
    if (!usedSchemas.has(id)) unused.set(`schemas/${name}`, builder.schemas.deref(id, id));
  }
  const used = new Set(builder.usedComponents);
  for (const [kind, context] of Object.entries(NON_SCHEMA_COMPONENTS)) {
    for (const name of sortCodePoint(Object.keys(components(doc, kind)))) {
      const id = formatPointer(['components', kind, name]);
      if (used.has(id)) continue;
      const site = builder.resolve(getAtPointer(doc, id) ?? null, id);
      unused.set(`${kind}/${name}`, builder.value(site.value, context, site.src));
    }
  }
  return unused;
}

/** Builds the normalized effective model of a standard OpenAPI document. */
export function buildModel(doc: JsonObject): EffectiveModel {
  const builder = new DocumentBuilder(doc);
  const collected: Collected = { operations: new Map(), operationIds: new Map(), security: [], info: [] };
  collectOperations(builder, doc, 'paths', collected);
  collectOperations(builder, doc, 'webhooks', collected);
  const rootEntries: ModelEntry[] = Object.entries(doc)
    .filter(([key]) => !TREE_ONLY(key) && key !== 'paths' && key !== 'webhooks' && key !== 'components')
    .map(([key, value]) => [
      key,
      builder.value(value, childContext(ROOT_CONTEXTS.openapi, key, {}), childPointer('', key)),
    ]);
  const rootSecurity = getProp(doc, 'security');
  if (isJsonArray(rootSecurity))
    collected.security.push({ scope: 'root', requirements: sortCodePoint(rootSecurity.map(requirementText)) });
  const schemes = new Map(
    sortCodePoint(Object.entries(components(doc, 'securitySchemes')), ([name]) => name).map(([name, value]) => {
      const site = builder.resolve(value, formatPointer(['components', 'securitySchemes', name]));
      return [name, builder.value(site.value, object('SecurityScheme'), site.src)] as const;
    }),
  );
  const unused = unusedComponents(builder, doc);
  return {
    operations: new Map(sortCodePoint(collected.operations, ([key]) => key)),
    operationIds: collected.operationIds,
    root: builder.nodes.map([...rootEntries, ...collected.info], ''),
    schemes,
    unused,
    names: {
      schemas: sortCodePoint(new Set([...Object.keys(components(doc, 'schemas')), ...markerNames(doc)])),
      securitySchemes: sortCodePoint(Object.keys(components(doc, 'securitySchemes'))),
    },
    discriminators: sortCodePoint(builder.schemas.facts, ([key]) => key).map(([, fact]) => fact),
    security: [...collected.security].sort((a, b) => codePointCompare(a.scope, b.scope)),
    refSiblingConflicts: builder.schemas.conflicts,
  };
}
