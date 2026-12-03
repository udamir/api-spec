/**
 * Steps 5 to 9 of the pipeline (AD §8.3): discriminators made explicit, component names, promotions, endpoints, shared
 * error responses, non-schema components inlined (IT-001 for unused ones unless `--drop-unused`), the schema graph,
 * placement by mode, and the emitted tree with every planned change the round-trip gate needs.
 */
import type { PlannedChange, ComponentKind } from '../../compare/index.ts';
import type { Layout, SharingMode } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { formatPointer, getObject, isJsonObject, sortCodePoint, type JsonObject } from '../../util/index.ts';
import { emitTree, type CopyGroup, type Provenance, type TreeFileValue } from '../emit/tree.ts';
import type { ExtractMode } from '../emit/endpoint.ts';
import { mergeable } from '../emit/schemas.ts';
import { InitStop, initFinding } from '../findings.ts';
import { explicitMappings, type ExplicitMapping } from './discriminators.ts';
import { planEndpoints, type PlannedEndpoint } from './endpoints.ts';
import { liftErrorResponses, type LiftedResponse } from './errors.ts';
import { convertLinks } from './links.ts';
import { buildSchemaGraph } from './graph.ts';
import { inlineComponents } from './inline.ts';
import { renameSchemas } from './names.ts';
import { placeSchemas, type PlacementPlan } from './placement.ts';
import { promoteTargets, type Promotion } from './promote.ts';
import { componentName, refOf, siblingsOf } from './refs.ts';
import { SCHEMA, eachSchema } from './walk.ts';
import { object } from '../../oas/index.ts';

export interface PlanOptions {
  readonly mode: SharingMode;
  readonly localTypes: boolean;
  readonly extract: ExtractMode;
  readonly dropUnused: boolean;
  readonly operationIds: ReadonlyMap<string, string>;
  readonly nameMap: ReadonlyMap<string, string>;
  readonly layout: Layout;
  readonly provenance: Omit<Provenance, 'origins'>;
}

export interface ImportPlan {
  readonly files: ReadonlyMap<string, TreeFileValue>;
  readonly changes: readonly PlannedChange[];
  readonly findings: readonly Finding[];
  readonly placement: PlacementPlan;
  readonly copyGroups: readonly CopyGroup[];
  readonly endpoints: readonly PlannedEndpoint[];
  readonly mappings: readonly ExplicitMapping[];
  readonly lifted: readonly LiftedResponse[];
  readonly promotions: readonly Promotion[];
}

const NON_SCHEMA: readonly ComponentKind[] = [
  'parameters',
  'requestBodies',
  'responses',
  'headers',
  'examples',
  'links',
  'callbacks',
  'pathItems',
];

type Inlined = PlannedEndpoint & { readonly content: JsonObject };

function inlineEndpoints(
  doc: JsonObject,
  endpoints: readonly PlannedEndpoint[],
): { endpoints: Inlined[]; used: Set<string> } {
  const used = new Set<string>();
  const broken: Finding[] = [];
  const inlined = endpoints.map((endpoint): Inlined => {
    const result = inlineComponents(doc, endpoint.operation);
    for (const key of result.used) used.add(key);
    for (const item of result.broken)
      broken.push(
        initFinding('RF-002', {
          template: 'target-missing',
          pointer: `${endpoint.pointer}${item.pointer}`,
          actual: item.ref,
        }),
      );
    return { ...endpoint, content: result.value };
  });
  if (broken.length > 0) throw new InitStop(broken);
  for (const kind of ['paths', 'webhooks'])
    for (const item of Object.values(getObject(doc, kind) ?? {})) {
      const ref = refOf(item);
      const name = ref === undefined ? undefined : componentName(ref, 'pathItems');
      if (name !== undefined) used.add(formatPointer(['components', 'pathItems', name]));
    }
  return { endpoints: inlined, used };
}

function unusedComponents(doc: JsonObject, used: ReadonlySet<string>, dropUnused: boolean): PlannedChange[] {
  const components = getObject(doc, 'components') ?? {};
  const unused = NON_SCHEMA.flatMap((kind) =>
    sortCodePoint(Object.keys(getObject(components, kind) ?? {}))
      .filter((name) => !used.has(formatPointer(['components', kind, name])))
      .map((component) => ({ kind, component })),
  );
  if (unused.length > 0 && !dropUnused)
    throw new InitStop(
      unused.map((item) =>
        initFinding('IT-001', {
          template: 'unused',
          pointer: formatPointer(['components', item.kind, item.component]),
        }),
      ),
    );
  return unused.map((item): PlannedChange => ({ type: 'removal', kind: item.kind, component: item.component }));
}

/** Business schemas that must be files: aliases, non-object schemas, and targets of siblings that cannot be merged. */
function forcedFiles(schemas: JsonObject, endpoints: readonly Inlined[]): Set<string> {
  const forced = new Set(
    Object.entries(schemas)
      .filter(([, value]) => !isJsonObject(value) || refOf(value) !== undefined)
      .map(([name]) => name),
  );
  const visit = (node: JsonObject): void => {
    const ref = refOf(node);
    const name = ref === undefined ? undefined : componentName(ref);
    if (name === undefined || Object.keys(node).length === 1) return;
    if (!mergeable(siblingsOf(node), schemas[name] ?? null)) forced.add(name);
  };
  for (const value of Object.values(schemas)) eachSchema(value, SCHEMA, visit);
  for (const endpoint of endpoints) eachSchema(endpoint.content, object('Operation'), visit);
  return forced;
}

function origins(lifted: readonly LiftedResponse[], promotions: readonly Promotion[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const item of lifted) out.set(item.model, `, lifted from response ${item.response}`);
  for (const item of promotions) out.set(item.name, `, promoted from ${item.pointer}`);
  return out;
}

function placementFindings(placement: PlacementPlan, mode: SharingMode): Finding[] {
  return placement.records.map((record) =>
    initFinding('IT-005', {
      template: 'placement',
      pointer: formatPointer(['components', 'schemas', record.component]),
      actual: {
        component: record.component,
        mode,
        placement: record.kind,
        reach: [...record.reach],
        users: [...record.users],
        reason: record.reason,
      },
    }),
  );
}

/** Plans and emits the tree of a converted (OpenAPI 3.1) input document. */
export function planImport(input: JsonObject, options: PlanOptions): ImportPlan {
  const explicit = explicitMappings(input);
  const renamed = renameSchemas(explicit.doc, options.nameMap);
  if (renamed.findings.length > 0) throw new InitStop(renamed.findings);
  const promoted = promoteTargets(renamed.doc);
  const linked = convertLinks(promoted.doc, planEndpoints(promoted.doc, options.operationIds).endpoints);
  const planned = planEndpoints(linked.doc, options.operationIds);
  const lifted = liftErrorResponses(
    linked.doc,
    planned.endpoints.map((endpoint) => endpoint.operation),
  );
  const doc = lifted.doc;
  const inlined = inlineEndpoints(doc, planned.endpoints);
  const removals = unusedComponents(doc, inlined.used, options.dropUnused);
  const schemas = getObject(getObject(doc, 'components') ?? {}, 'schemas') ?? {};
  const graph = buildSchemaGraph(
    schemas,
    inlined.endpoints.map((endpoint) => ({ operationId: endpoint.operationId, content: endpoint.content })),
  );
  const forced = forcedFiles(schemas, inlined.endpoints);
  const placement = placeSchemas({ graph, schemas, mode: options.mode, localTypes: options.localTypes, forced });
  const tree = emitTree({
    doc,
    endpoints: inlined.endpoints,
    placement,
    layout: options.layout,
    mode: options.mode,
    extract: options.extract,
    pathFields: planned.pathFields,
    provenance: { ...options.provenance, origins: origins(lifted.lifted, promoted.promotions) },
  });
  return {
    files: tree.files,
    changes: [
      ...renamed.changes,
      ...promoted.changes,
      ...linked.changes,
      ...lifted.changes,
      ...planned.changes,
      ...removals,
      ...tree.changes,
    ],
    findings: [...planned.findings, ...placementFindings(placement, options.mode)],
    placement,
    copyGroups: tree.copyGroups,
    endpoints: planned.endpoints,
    mappings: explicit.mappings,
    lifted: lifted.lifted,
    promotions: promoted.promotions,
  };
}
