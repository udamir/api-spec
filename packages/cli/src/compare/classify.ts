/**
 * The change classifier (AD §7.1, §16.3): breaking, non-breaking or annotation, for one schema value at a position
 * (model files), for every endpoint of two effective models, for the document level, and the version move of a file.
 * Consumed by migration apply (versions, RV-006), diff, changelog and rebase (K5).
 */
import { codePointCompare, deepEqual, getOr, type Json } from '../util/index.ts';
import type { EffectiveModel, SecurityFact } from './model.ts';
import { NodeFactory, childOf, type ModelNode } from './node.ts';
import { schemaGraph, schemaRefs } from './refs.ts';
import { object } from '../oas/index.ts';
import { SchemaBuilder } from './schema.ts';
import { newSchemaWalk, schemaChanges, type SchemaWalk } from './classifySchema.ts';
import { nodeValue, operationFields, operationSite, type OperationScope } from './classifyOperation.ts';
import { ANNOTATION, BREAKING, NON_BREAKING, sideOf, worstClass, type Side, type Verdict } from './classifyRules.ts';
import type { ChangeClass, ClassifiedChange, EndpointChanges, Position } from './classifyTypes.ts';

const SCHEMA = object('Schema');

/**
 * The schema node of a raw schema value: references to other files stay unresolved leaves (compared by target file);
 * fragment references (`#`, `#/properties/a`) resolve inside the value, their reference cycles found from every one
 * of them, so a recursive schema is built as a cycle.
 */
function schemaNode(nodes: NodeFactory, value: Json): ModelNode {
  const graph = schemaGraph(value, schemaRefs(value, SCHEMA));
  return new SchemaBuilder({ doc: value, graph, nodes }).schema(value, '');
}

/**
 * The changes between two values of a schema used at `position`; pointers and schema paths are relative to the schema.
 * A reference to the same file at another version is an annotation (`reference-move`), to another file breaking.
 */
export function classifySchemaChange(before: Json, after: Json, position: Position): ClassifiedChange[] {
  const nodes = new NodeFactory();
  const pair = { before: schemaNode(nodes, before), after: schemaNode(nodes, after) };
  return schemaChanges(newSchemaWalk(), pair, sideOf(position)).map((item) => ({
    class: item.class,
    action: item.action,
    keyword: item.keyword,
    rule: item.rule,
    pointer: item.path,
    context: { direction: position, schemaPath: item.path },
    ...(item.before === undefined ? {} : { before: item.before }),
    ...(item.after === undefined ? {} : { after: item.after }),
  }));
}

function requirementScopes(requirement: string): Map<string, Set<string>> {
  return new Map(
    requirement.split('+').map((part): [string, Set<string>] => {
      const match = /^(.*)\[(.*)\]$/.exec(part);
      const scopes = match?.[2] ?? '';
      return [match?.[1] ?? part, new Set(scopes === '' ? [] : scopes.split(','))];
    }),
  );
}

/** Whether `candidate` needs at most the schemes and scopes of `removed` (a client of `removed` still passes). */
function needsLess(candidate: string, removed: string): boolean {
  const have = requirementScopes(removed);
  return [...requirementScopes(candidate)].every(([scheme, scopes]) => {
    const granted = have.get(scheme);
    return granted !== undefined && [...scopes].every((scope) => granted.has(scope));
  });
}

/** Whether requirements let a client in without credentials (no requirement at all, or the empty one `{}`). */
function isAnonymous(requirements: readonly string[]): boolean {
  return requirements.length === 0 || requirements.includes('{}');
}

/**
 * Effective security requirements compared as alternative sets: breaking when a client of the before side can fail
 * the after side. Anonymous access that is taken away is breaking (api-smart-diff 2.0.2: `security add breaking`);
 * an alternative that is removed must be covered by an added one that needs at most its schemes and scopes.
 */
function securityVerdict(before: readonly string[], after: readonly string[]): Verdict {
  if (isAnonymous(after)) return { class: NON_BREAKING, rule: 'security' };
  if (isAnonymous(before)) return { class: BREAKING, rule: 'security' };
  const kept = new Set(after);
  const removed = before.filter((item) => !kept.has(item));
  const added = after.filter((item) => !before.includes(item));
  const covered = removed.every((item) => added.some((candidate) => needsLess(candidate, item)));
  return { class: covered ? NON_BREAKING : BREAKING, rule: 'security' };
}

function securityFacts(model: EffectiveModel): ReadonlyMap<string, readonly string[]> {
  return new Map(model.security.map((fact: SecurityFact) => [fact.scope, fact.requirements] as const));
}

function securityChanges(models: Models, route: string, endpoint: string | undefined): ClassifiedChange[] {
  const before = getOr(models.security.before, route, []);
  const after = getOr(models.security.after, route, []);
  if (before.join('|') === after.join('|')) return [];
  return [
    {
      ...securityVerdict(before, after),
      action: 'replace',
      keyword: 'security',
      pointer: '/security',
      context: { ...(endpoint === undefined ? {} : { endpoint }), route },
      before: [...before],
      after: [...after],
    },
  ];
}

interface Models {
  readonly before: EffectiveModel;
  readonly after: EffectiveModel;
  readonly security: {
    readonly before: ReadonlyMap<string, readonly string[]>;
    readonly after: ReadonlyMap<string, readonly string[]>;
  };
}

function isDeprecated(node: ModelNode | undefined): boolean {
  const flag = childOf(node, 'deprecated');
  return flag?.t === 'leaf' && flag.value === true;
}

function presenceChange(
  route: string,
  operationId: string | undefined,
  node: ModelNode,
  added: boolean,
): EndpointChanges {
  const change: ClassifiedChange = {
    class: added ? NON_BREAKING : BREAKING,
    action: added ? 'add' : 'remove',
    keyword: 'operation',
    rule: 'operation',
    pointer: '',
    context: { ...(operationId === undefined ? {} : { endpoint: operationId }), route },
    ...(added ? { after: nodeValue(node) } : { before: nodeValue(node) }),
  };
  return {
    route,
    ...(operationId === undefined ? {} : { operationId }),
    status: added ? 'added' : 'removed',
    class: change.class,
    changes: [change],
  };
}

function schemeNames(requirements: readonly string[]): Set<string> {
  return new Set(requirements.flatMap((requirement) => [...requirementScopes(requirement).keys()]));
}

/**
 * Changes of the security schemes an endpoint requires on both sides (AD §16.3: non-schema components are resolved into
 * their uses): a client of the endpoint now sends another header or token, so it is the endpoint's change, classified
 * like the scheme's (documentation-only edits stay document-level). Requirement changes are `securityChanges`'.
 */
function schemeChanges(models: Models, route: string, endpoint: string | undefined): ClassifiedChange[] {
  const before = schemeNames(getOr(models.security.before, route, []));
  const after = schemeNames(getOr(models.security.after, route, []));
  return [...after]
    .filter((name) => before.has(name))
    .sort(codePointCompare)
    .flatMap((name) => {
      const pair = pairOf(models.before.schemes.get(name), models.after.schemes.get(name));
      if (pair.before?.hash === pair.after?.hash) return [];
      const change = documentChange(`/components/securitySchemes/${name}`, pair, schemeVerdict(pair));
      if (change.class === ANNOTATION) return [];
      return [{ ...change, context: { ...(endpoint === undefined ? {} : { endpoint }), route } }];
    });
}

/**
 * The data side of a route's request: a webhook route (`webhook <METHOD> <name>`, layout `routeKey`) is sent by the
 * provider and read by the consumer, so its sides swap as a callback's do.
 */
function routeSide(route: string): Side {
  return route.startsWith('webhook ') ? 'out' : 'in';
}

function changedEndpoint(
  models: Models,
  route: string,
  nodes: { readonly before: ModelNode; readonly after: ModelNode; readonly walk: SchemaWalk },
): EndpointChanges | undefined {
  const operationId = models.after.operationIds.get(route) ?? models.before.operationIds.get(route);
  const scope: OperationScope = {
    walk: nodes.walk,
    route,
    ...(operationId === undefined ? {} : { endpoint: operationId }),
    out: [],
  };
  if (nodes.before.hash !== nodes.after.hash) operationFields(scope, operationSite(routeSide(route)), nodes);
  const changes = [
    ...scope.out,
    ...securityChanges(models, route, operationId),
    ...schemeChanges(models, route, operationId),
  ];
  const cls = worstClass(changes.map((item) => item.class));
  if (cls === undefined) return undefined;
  const deprecated = !isDeprecated(nodes.before) && isDeprecated(nodes.after);
  return {
    route,
    ...(operationId === undefined ? {} : { operationId }),
    status: deprecated ? 'deprecated' : 'changed',
    class: cls,
    changes,
  };
}

/**
 * The classified changes of every endpoint that differs between two effective models, in route order: added and
 * removed endpoints, endpoints that became deprecated, and changed ones (security requirement changes included).
 */
export function classifyEndpoints(before: EffectiveModel, after: EffectiveModel): EndpointChanges[] {
  const models: Models = { before, after, security: { before: securityFacts(before), after: securityFacts(after) } };
  const walk = newSchemaWalk();
  const routes = [...new Set([...before.operations.keys(), ...after.operations.keys()])].sort(codePointCompare);
  return routes.flatMap((route) => {
    const left = before.operations.get(route);
    const right = after.operations.get(route);
    if (left === undefined && right !== undefined)
      return [presenceChange(route, after.operationIds.get(route), right, true)];
    if (right === undefined && left !== undefined)
      return [presenceChange(route, before.operationIds.get(route), left, false)];
    /* v8 ignore next -- a route comes from one of the two models */
    if (left === undefined || right === undefined) return [];
    const changed = changedEndpoint(models, route, { before: left, after: right, walk });
    return changed === undefined ? [] : [changed];
  });
}

const ROOT_ANNOTATIONS: ReadonlySet<string> = new Set([
  'info',
  'servers',
  'tags',
  'externalDocs',
  'openapi',
  'jsonSchemaDialect',
  '~paths',
  '~webhooks',
]);

function entriesOf(node: ModelNode): ReadonlyMap<string, ModelNode> {
  return new Map(node.t === 'map' || node.t === 'omap' ? node.entries : []);
}

function documentChange(
  pointer: string,
  pair: { readonly before?: ModelNode; readonly after?: ModelNode },
  verdict: Verdict & { readonly keyword: string },
): ClassifiedChange {
  const { before, after } = pair;
  return {
    class: verdict.class,
    rule: verdict.rule,
    keyword: verdict.keyword,
    action: before === undefined ? 'add' : after === undefined ? 'remove' : 'replace',
    pointer,
    context: {},
    ...(before === undefined ? {} : { before: nodeValue(before) }),
    ...(after === undefined ? {} : { after: nodeValue(after) }),
  };
}

function differingKeys(
  before: ReadonlyMap<string, ModelNode>,
  after: ReadonlyMap<string, ModelNode>,
): { key: string; before?: ModelNode; after?: ModelNode }[] {
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort(codePointCompare)
    .map((key) => ({ key, ...pairOf(before.get(key), after.get(key)) }))
    .filter((item) => item.before?.hash !== item.after?.hash);
}

function pairOf(
  before: ModelNode | undefined,
  after: ModelNode | undefined,
): { before?: ModelNode; after?: ModelNode } {
  return { ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) };
}

function rootVerdict(key: string): Verdict & { readonly keyword: string } {
  if (key === 'security') return { class: ANNOTATION, rule: 'security', keyword: key };
  const annotation = ROOT_ANNOTATIONS.has(key) || key.startsWith('x-');
  return { class: annotation ? ANNOTATION : BREAKING, rule: annotation ? 'annotation' : 'uncovered', keyword: key };
}

function schemeVerdict(pair: {
  readonly before?: ModelNode;
  readonly after?: ModelNode;
}): Verdict & { keyword: string } {
  if (pair.before === undefined) return { class: NON_BREAKING, rule: 'security-scheme', keyword: 'securitySchemes' };
  if (pair.after === undefined) return { class: BREAKING, rule: 'security-scheme', keyword: 'securitySchemes' };
  const fields = differingKeys(entriesOf(pair.before), entriesOf(pair.after)).map((item) => item.key);
  const documentation = fields.every((key) => key === 'description' || key.startsWith('x-'));
  return { class: documentation ? ANNOTATION : BREAKING, rule: 'security-scheme', keyword: 'securitySchemes' };
}

/**
 * Document-level changes: root fields (`info`, `servers`, `tags`, path-level fields are annotations; root `security`
 * is classified per endpoint, so here it is an annotation) and security scheme definitions.
 */
export function classifyDocument(before: EffectiveModel, after: EffectiveModel): ClassifiedChange[] {
  const root = differingKeys(entriesOf(before.root), entriesOf(after.root)).map((item) =>
    documentChange(`/${item.key}`, item, rootVerdict(item.key)),
  );
  const schemes = differingKeys(before.schemes, after.schemes).map((item) =>
    documentChange(`/components/securitySchemes/${item.key}`, item, schemeVerdict(item)),
  );
  return [...root, ...schemes];
}

/** The role of a file for its version move (AD §7.1). */
export type FileRole = 'model' | 'example' | 'view' | 'endpoint';

/** `none` (no change), `revision` or `major`. */
export type VersionMove = 'none' | 'revision' | 'major';

export type FileMoveInput =
  /** A schema file: classified in every position a schema can be used in */
  | { readonly role: 'model'; readonly before: Json; readonly after: Json }
  /** An example file: examples never break */
  | { readonly role: 'example'; readonly before: Json; readonly after: Json }
  /** A view: classified in the positions of the endpoints that use it */
  | { readonly role: 'view'; readonly before: Json; readonly after: Json; readonly positions: readonly Position[] }
  /** An endpoint: its classified changes from `classifyEndpoints` (`undefined` when it did not change) */
  | { readonly role: 'endpoint'; readonly changes: EndpointChanges | undefined };

export interface FileMove {
  readonly move: VersionMove;
  /** `false` for a major move of an endpoint: a breaking change needs a new endpoint version (RV-006) */
  readonly allowed: boolean;
  readonly changes: readonly ClassifiedChange[];
  readonly breaking: readonly ClassifiedChange[];
}

const EVERY_POSITION: readonly Position[] = ['request', 'response'];

function moveOf(changed: boolean, changes: readonly ClassifiedChange[]): FileMove {
  const breaking = changes.filter((item) => item.class === BREAKING);
  const move: VersionMove = breaking.length > 0 ? 'major' : changed ? 'revision' : 'none';
  return { move, allowed: true, changes, breaking };
}

function positionsOf(input: FileMoveInput): readonly Position[] {
  if (input.role === 'model') return EVERY_POSITION;
  return input.role === 'view' ? input.positions : [];
}

/**
 * The version move of a file (AD §7.1): a model file moves to a major version when a change is breaking in any position
 * a schema can be used in; a view when it is breaking in a position where an endpoint uses it; an example file and every
 * other change take a revision. An endpoint's breaking change is a major move that is not allowed (RV-006).
 */
export function fileVersionMove(input: FileMoveInput): FileMove {
  if (input.role === 'endpoint') {
    const changes = input.changes?.changes ?? [];
    const result = moveOf(changes.length > 0, changes);
    return { ...result, allowed: result.move !== 'major' };
  }
  const changed = !deepEqual(input.before, input.after);
  const changes = positionsOf(input).flatMap((position) => classifySchemaChange(input.before, input.after, position));
  return moveOf(changed || changes.length > 0, changes);
}

/** The worst class of a list of changes, or `undefined` for none. */
export function worstChange(changes: readonly ClassifiedChange[]): ChangeClass | undefined {
  return worstClass(changes.map((item) => item.class));
}
