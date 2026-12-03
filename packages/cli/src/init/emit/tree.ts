/**
 * The tree of an import (AD §4.1, §8.3 steps 8–9): endpoint files, model files (`types/`, `schemas/`, `schemas/errors/`,
 * `examples/`) under `v1.0` with their `BASELINE` entry, security schemes, `_examples/` files and `openapi.yaml` with
 * `x-aspec-paths` and the root index. Values are returned with their root kind; serialization is the caller's.
 */
import type { PlannedChange } from '../../compare/index.ts';
import {
  ROOT_FILE,
  buildRootIndex,
  endpointPath,
  fileNameOf,
  type Layout,
  type Route,
  type SharingMode,
} from '../../layout/index.ts';
import type { RootKind } from '../../oas/index.ts';
import { BASE_VERSION, baselineEntry, wrapModel } from '../../revision/index.ts';
import { asciiFold } from '../../store/index.ts';
import {
  getObject,
  getOr,
  objectFromEntries,
  pushTo,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import type { PlannedEndpoint } from '../plan/endpoints.ts';
import type { PlacementPlan } from '../plan/placement.ts';
import { PATH_FIELDS_KEY } from '../../assemble/index.ts';
import { emitEndpoint, type EndpointState, type ExtractMode } from './endpoint.ts';
import { SchemaEmitter, type SchemaFile } from './schemas.ts';

export interface TreeFileValue {
  readonly value: Json;
  readonly kind: RootKind;
}

export interface Provenance {
  /** The input as recorded in notes and the manifest */
  readonly input: string;
  /** The input's `openapi` value */
  readonly version: string;
  /** Extra origin text of a component (`, lifted from response BadRequest`) */
  readonly origins: ReadonlyMap<string, string>;
}

export interface TreeInput {
  readonly doc: JsonObject;
  readonly endpoints: readonly (PlannedEndpoint & { readonly content: JsonObject })[];
  readonly placement: PlacementPlan;
  readonly layout: Layout;
  readonly mode: SharingMode;
  readonly extract: ExtractMode;
  readonly pathFields: JsonObject;
  readonly provenance: Provenance;
}

export interface CopyGroup {
  readonly component: string;
  /** Endpoints holding an inline copy (bundle names `<Op><Name>` when there are several) */
  readonly endpoints: readonly string[];
}

export interface TreeOutput {
  readonly files: ReadonlyMap<string, TreeFileValue>;
  readonly changes: readonly PlannedChange[];
  readonly copyGroups: readonly CopyGroup[];
  readonly endpointFiles: readonly { readonly file: string; readonly route: Route; readonly operationId: string }[];
}

const FILE_KINDS = new Set(['type', 'error', 'public', 'shared']);
const ROOT_EXCLUDED = new Set(['paths', 'webhooks', 'components']);

function note(input: TreeInput, file: SchemaFile, inlined: ReadonlySet<string>): string {
  const { provenance } = input;
  const origin = getOr(provenance.origins, file.component, '');
  const copy = file.endpoint === undefined ? '' : `, copy for ${file.endpoint}`;
  const why = input.mode === 'shared' ? 'one user' : 'copy';
  const inline = sortCodePoint(inlined).map((name) => `; ${name} inline (${why})`).join('');
  return `Import of ${provenance.input} (OpenAPI ${provenance.version}, mode ${input.mode}), component ${file.component}${origin}${copy}${inline}`;
}

function modelValue(content: Json, text: string): JsonObject {
  return wrapModel({ version: BASE_VERSION, content, history: [{ version: BASE_VERSION, entry: baselineEntry(text) }] });
}

function schemaFiles(input: TreeInput, emitter: SchemaEmitter, files: Map<string, TreeFileValue>): void {
  for (const record of input.placement.records) if (FILE_KINDS.has(record.kind)) emitter.pathOf(record.component);
  for (let file = emitter.next(); file !== undefined; file = emitter.next()) {
    const content = emitter.schema(emitter.content(file.component), {
      from: file.path,
      chain: [file.component],
      ...(file.endpoint === undefined ? {} : { endpoint: file.endpoint }),
    });
    const inlined = getOr(emitter.inlined, file.path, new Set<string>());
    files.set(file.path, { value: modelValue(content, note(input, file, inlined)), kind: 'schema-model' });
  }
}

function copyChanges(emitter: SchemaEmitter): PlannedChange[] {
  const byComponent = new Map<string, string[]>();
  const plain = new Set<string>();
  for (const file of emitter.files.values()) {
    if (file.endpoint === undefined) plain.add(file.component);
    else pushTo(byComponent, file.component, file.name);
  }
  return sortCodePoint(byComponent, ([component]) => component).map(([component, copies]): PlannedChange => ({
    type: 'copy',
    component,
    copies: sortCodePoint(plain.has(component) ? [component, ...copies] : copies),
  }));
}

function rootValue(input: TreeInput, endpoints: TreeOutput['endpointFiles']): JsonObject {
  const own = Object.entries(input.doc).filter(([key]) => !ROOT_EXCLUDED.has(key));
  const fields = Object.keys(input.pathFields).length === 0 ? [] : [[PATH_FIELDS_KEY, input.pathFields] as const];
  return { ...objectFromEntries([...own, ...fields]), ...buildRootIndex(endpoints) };
}

function securitySchemes(input: TreeInput, files: Map<string, TreeFileValue>): void {
  const schemes = getObject(getObject(input.doc, 'components') ?? {}, 'securitySchemes') ?? {};
  for (const [name, scheme] of Object.entries(schemes))
    files.set(`securitySchemes/${fileNameOf(name)}`, { value: scheme, kind: 'security-scheme' });
}

function sharedExampleFiles(input: TreeInput, state: EndpointState, files: Map<string, TreeFileValue>): void {
  for (const [model, examples] of sortCodePoint(state.sharedExamples, ([name]) => name)) {
    const text = `Import of ${input.provenance.input} (OpenAPI ${input.provenance.version}, mode ${input.mode}), examples of ${model}`;
    files.set(`examples/${fileNameOf(model)}`, { value: modelValue(objectFromEntries(examples), text), kind: 'example-model' });
  }
}

function endpointFiles(input: TreeInput, state: EndpointState, files: Map<string, TreeFileValue>): TreeOutput['endpointFiles'] {
  return input.endpoints.map((endpoint) => {
    const file = endpointPath(endpoint.route, endpoint.operationId, input.layout);
    const emitted = emitEndpoint({ ...endpoint, file }, state);
    files.set(file, { value: emitted.value, kind: 'endpoint' });
    if (emitted.examples !== undefined)
      files.set(emitted.examples.path, { value: emitted.examples.value, kind: 'endpoint-examples' });
    return { file, route: endpoint.route, operationId: endpoint.operationId };
  });
}

/** Builds every tree file of the import. */
export function emitTree(input: TreeInput): TreeOutput {
  const schemas = getObject(getObject(input.doc, 'components') ?? {}, 'schemas') ?? {};
  const emitter = new SchemaEmitter({ schemas, kinds: input.placement.kinds, mode: input.mode });
  const state: EndpointState = {
    emitter,
    sharedExamples: new Map(),
    extract: input.extract,
    taken: new Set(Object.keys(schemas).map(asciiFold)),
    changes: [],
  };
  const files = new Map<string, TreeFileValue>();
  const endpoints = endpointFiles(input, state, files);
  schemaFiles(input, emitter, files);
  securitySchemes(input, files);
  sharedExampleFiles(input, state, files);
  files.set(ROOT_FILE, { value: rootValue(input, endpoints), kind: 'openapi' });
  const copyGroups = sortCodePoint(emitter.copies, ([name]) => name).map(([component, users]) => ({
    component,
    endpoints: sortCodePoint(users),
  }));
  return { files, changes: [...state.changes, ...copyChanges(emitter)], copyGroups, endpointFiles: endpoints };
}

