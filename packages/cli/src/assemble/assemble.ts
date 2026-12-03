/**
 * The virtual root document (AD §11.2 step 3, §14.2 steps 2–4): one OpenAPI 3.1 document assembled from a tree, the same
 * assembly for `check`, `bundle` and the equality gates.
 *
 * - `openapi.yaml` without its root index and without `x-aspec-paths`;
 * - every endpoint as an operation under `paths` (or `webhooks`), placed by `x-aspec-endpoint`, its `operationId` from
 *   the file name, without `x-aspec-endpoint`, `x-aspec-versions` and `x-aspec-webhook`; `x-aspec-paths` fields onto
 *   their Path Items;
 * - `components/schemas` from the model files of `schemas/` and `types/` (current version, names from file names) and
 *   `components/securitySchemes` from `securitySchemes/`;
 * - references into model files become `#/components/schemas/<Name>` (version fragments dropped), references to
 *   example files are inlined, discriminator mappings to model files become component references.
 *
 * The origin index maps every pointer of the result back to its tree file, pointer and range.
 */
import { filesOfKind, routeKey, stripRootIndex, type Route, type Tree, type TreeFile } from '../layout/index.ts';
import { order } from '../normalize/index.ts';
import { ROOT_CONTEXTS, childContext, object, type Context, type ObjectType } from '../oas/index.ts';
import { resolveReference } from '../revision/index.ts';
import {
  childPointer,
  getAtPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { componentRef, componentTable, type ComponentTable } from './components.ts';
import { OriginRecorder, type OriginIndex } from './origins.ts';

/** File-level markers that never reach the assembled document. */
export const FILE_MARKERS: readonly string[] = ['x-aspec-endpoint', 'x-aspec-versions', 'x-aspec-webhook'];
/** The `openapi.yaml` member that holds path-level fields (AD §5.4). */
export const PATH_FIELDS_KEY = 'x-aspec-paths';

export interface AssembledOperation {
  /** Endpoint file */
  readonly file: string;
  readonly operationId: string;
  readonly route: Route;
  /** Pointer of the operation in the assembled document */
  readonly pointer: string;
}

export interface Assembled {
  readonly document: JsonObject;
  readonly origins: OriginIndex;
  readonly components: ComponentTable;
  /** Placed operations by route key (`GET /a/{}`) */
  readonly operations: ReadonlyMap<string, AssembledOperation>;
  /** Endpoints whose route key an earlier endpoint already has (TR-010); one with the same path and method is not placed */
  readonly routeCollisions: readonly AssembledOperation[];
}

export interface AssembleOptions {
  /** A component table to use instead of the tree's own (the bundle extends it) */
  readonly components?: ComponentTable;
}

interface Scope {
  readonly tree: Tree;
  readonly components: ComponentTable;
  readonly origins: OriginRecorder;
}

interface Place {
  readonly file: TreeFile;
  /** Pointer of the node in its file */
  readonly filePointer: string;
  /** Pointer of the node in the assembled document */
  readonly docPointer: string;
}

const EXAMPLE = object('Example');
const INLINED_KINDS: ReadonlySet<string> = new Set(['example-model', 'endpoint-examples']);

function child(place: Place, key: string | number): Place {
  return {
    file: place.file,
    filePointer: childPointer(place.filePointer, key),
    docPointer: childPointer(place.docPointer, key),
  };
}

function entriesOf(value: Json): readonly (readonly [string, Json])[] {
  return isJsonObject(value) ? Object.entries(value) : [];
}

function without(value: Json, keys: readonly string[]): JsonObject {
  return objectFromEntries(entriesOf(value).filter(([key]) => !keys.includes(key)));
}

function transformChildren(scope: Scope, node: Json, context: Context, place: Place): Json {
  if (isJsonArray(node))
    return node.map((item, index) => transform(scope, item, childContext(context, index, item), child(place, index)));
  return objectFromEntries(
    entriesOf(node).map(([key, item]) => [
      key,
      transform(scope, item, childContext(context, key, item), child(place, key)),
    ]),
  );
}

/** A reference to a model file as a component reference; any other reference unchanged. */
export function mapReference(components: ComponentTable, from: string, ref: string): string {
  const resolved = resolveReference(from, ref);
  if (!resolved.ok) return ref;
  const name = components.byFile.get(resolved.file);
  return name === undefined ? ref : componentRef(name, resolved.rest);
}

/** The example node a reference names, inlined with the reference's sibling overrides (`summary`, `description`). */
function inlineExample(
  scope: Scope,
  reference: { readonly node: JsonObject; readonly ref: string },
  place: Place,
): Json | undefined {
  const resolved = resolveReference(place.file.path, reference.ref);
  const target = resolved.ok ? scope.tree.files.get(resolved.file) : undefined;
  if (!resolved.ok || target === undefined || !INLINED_KINDS.has(target.kind)) return undefined;
  const node = getAtPointer(target.value, resolved.pointer);
  if (node === undefined) return undefined;
  scope.origins.set(place.docPointer, { file: target.path, pointer: resolved.pointer, role: 'definition' });
  const siblings = Object.entries(reference.node).filter(([key]) => key !== '$ref');
  for (const [key] of siblings) {
    const at = child(place, key);
    scope.origins.set(at.docPointer, { file: place.file.path, pointer: at.filePointer, role: 'definition' });
  }
  const merged = isJsonObject(node) ? objectFromEntries([...Object.entries(node), ...siblings]) : node;
  return transform(scope, merged, EXAMPLE, {
    file: target,
    filePointer: resolved.pointer,
    docPointer: place.docPointer,
  });
}

function mapDiscriminator(scope: Scope, node: JsonObject, place: Place): JsonObject {
  const mapping = getProp(node, 'mapping');
  if (!isJsonObject(mapping)) return node;
  const mapped = objectFromEntries(
    Object.entries(mapping).map(([key, value]) => [
      key,
      isString(value) ? mapReference(scope.components, place.file.path, value) : value,
    ]),
  );
  return objectFromEntries(Object.entries(node).map(([key, value]) => [key, key === 'mapping' ? mapped : value]));
}

function transformObject(scope: Scope, node: JsonObject, type: ObjectType, place: Place): Json {
  const context = object(type);
  const ref = getProp(node, '$ref');
  if (!isString(ref)) {
    const own = type === 'Discriminator' ? mapDiscriminator(scope, node, place) : node;
    return transformChildren(scope, own, context, place);
  }
  const inlined = inlineExample(scope, { node, ref }, place);
  if (inlined !== undefined) return inlined;
  const mapped = mapReference(scope.components, place.file.path, ref);
  return transformChildren(
    scope,
    objectFromEntries(Object.entries(node).map(([key, value]) => [key, key === '$ref' ? mapped : value])),
    context,
    place,
  );
}

function transform(scope: Scope, node: Json, context: Context, place: Place): Json {
  if (context.kind === 'opaque' || context.kind === 'text' || context.kind === 'scalar') return node;
  if (isJsonObject(node) && context.kind === 'object') return transformObject(scope, node, context.type, place);
  return isJsonArray(node) || isJsonObject(node) ? transformChildren(scope, node, context, place) : node;
}

/** Places one file's content at `docPointer`, recording its origin. */
function placeFile(
  scope: Scope,
  file: TreeFile,
  at: { readonly docPointer: string; readonly content: Json; readonly context: Context },
): Json {
  scope.origins.set(at.docPointer, { file: file.path, pointer: file.contentPointer, role: 'definition' });
  return transform(scope, at.content, at.context, {
    file,
    filePointer: file.contentPointer,
    docPointer: at.docPointer,
  });
}

type Methods = Map<string, Json>;

interface PathBuild {
  readonly paths: Map<string, Methods>;
  readonly webhooks: Map<string, Methods>;
}

function operationPlace(
  route: Route,
  build: PathBuild,
): { readonly pointer: string; readonly methods: Methods; readonly method: string } {
  const [container, key, items] =
    route.kind === 'path'
      ? (['paths', route.path, build.paths] as const)
      : (['webhooks', route.name, build.webhooks] as const);
  const methods = items.get(key) ?? new Map<string, Json>();
  items.set(key, methods);
  const method = route.method.toLowerCase();
  return { pointer: childPointer(childPointer(`/${container}`, key), method), methods, method };
}

function placeOperation(scope: Scope, file: TreeFile, build: PathBuild): AssembledOperation | undefined {
  const { route, name: operationId } = file;
  if (route === undefined || operationId === undefined) return undefined;
  const { pointer, methods, method } = operationPlace(route, build);
  const placed = { file: file.path, operationId, route, pointer };
  if (methods.has(method)) return placed;
  const operation = placeFile(scope, file, {
    docPointer: pointer,
    content: without(file.content, FILE_MARKERS),
    context: ROOT_CONTEXTS.endpoint,
  });
  scope.origins.set(childPointer(pointer, 'operationId'), { file: file.path, pointer: '', role: 'generated' });
  methods.set(
    method,
    objectFromEntries([['operationId', operationId], ...Object.entries(without(operation, ['operationId']))]),
  );
  return placed;
}

function pathFields(scope: Scope, root: TreeFile): Map<string, Json> {
  const fields = getProp(without(root.value, []), PATH_FIELDS_KEY);
  return new Map(
    entriesOf(fields ?? null).map(([path, item]) => {
      const filePointer = childPointer(childPointer('', PATH_FIELDS_KEY), path);
      const docPointer = childPointer('/paths', path);
      scope.origins.set(docPointer, { file: root.path, pointer: filePointer, role: 'definition' });
      return [path, transform(scope, item, object('PathItem'), { file: root, filePointer, docPointer })];
    }),
  );
}

function pathObject(build: ReadonlyMap<string, Methods>, fields: ReadonlyMap<string, Json>): JsonObject {
  const keys = new Set([...build.keys(), ...fields.keys()]);
  return objectFromEntries(
    [...keys].map((key) => [
      key,
      objectFromEntries([...entriesOf(fields.get(key) ?? null), ...(build.get(key) ?? [])]),
    ]),
  );
}

function schemaComponents(scope: Scope): [string, Json][] {
  return [...scope.components.byFile].flatMap(([path, name]): [string, Json][] => {
    const file = scope.tree.files.get(path);
    if (file === undefined) return [];
    const docPointer = childPointer('/components/schemas', name);
    return [[name, placeFile(scope, file, { docPointer, content: file.content, context: object('Schema') })]];
  });
}

function schemeComponents(scope: Scope): [string, Json][] {
  return filesOfKind(scope.tree, 'security-scheme').flatMap((file): [string, Json][] => {
    if (file.folder !== 'securitySchemes' || file.name === undefined) return [];
    const docPointer = childPointer('/components/securitySchemes', file.name);
    return [
      [
        file.name,
        placeFile(scope, file, { docPointer, content: file.content, context: ROOT_CONTEXTS['security-scheme'] }),
      ],
    ];
  });
}

function componentsOf(scope: Scope): JsonObject {
  const schemas = schemaComponents(scope);
  const schemes = schemeComponents(scope);
  return {
    ...(schemas.length > 0 ? { schemas: objectFromEntries(schemas) } : {}),
    ...(schemes.length > 0 ? { securitySchemes: objectFromEntries(schemes) } : {}),
  };
}

function rootOf(scope: Scope, rootFile: TreeFile | undefined): JsonObject {
  if (rootFile === undefined || !rootFile.parsed) return { openapi: '3.1.0' };
  const content = without(stripRootIndex(rootFile.value), [PATH_FIELDS_KEY]);
  return without(placeFile(scope, rootFile, { docPointer: '', content, context: ROOT_CONTEXTS.openapi }), []);
}

function markGenerated(scope: Scope, document: JsonObject): void {
  for (const [key, value] of Object.entries(document)) {
    if (key !== 'paths' && key !== 'webhooks' && key !== 'components') continue;
    const pointer = childPointer('', key);
    for (const at of [pointer, ...entriesOf(value).map(([name]) => childPointer(pointer, name))])
      scope.origins.setDefault(at, { file: 'openapi.yaml', pointer: '', role: 'generated' });
  }
}

function placeOperations(scope: Scope, build: PathBuild): Pick<Assembled, 'operations' | 'routeCollisions'> {
  const operations = new Map<string, AssembledOperation>();
  const routeCollisions: AssembledOperation[] = [];
  for (const file of filesOfKind(scope.tree, 'endpoint')) {
    const placed = placeOperation(scope, file, build);
    if (placed === undefined) continue;
    const key = routeKey(placed.route);
    if (operations.has(key)) routeCollisions.push(placed);
    else operations.set(key, placed);
  }
  return { operations, routeCollisions };
}

/** Assembles the virtual root document of a tree, with its origin index. */
export function assemble(tree: Tree, options: AssembleOptions = {}): Assembled {
  const rootFile = tree.files.get('openapi.yaml');
  const ranges = (file: string, pointer: string) => tree.files.get(file)?.ranges.get(pointer);
  const scope: Scope = {
    tree,
    components: options.components ?? componentTable(tree),
    origins: new OriginRecorder(ranges),
  };
  const root = rootOf(scope, rootFile);
  const build: PathBuild = { paths: new Map(), webhooks: new Map() };
  const placed = placeOperations(scope, build);
  const fields = rootFile === undefined ? new Map<string, Json>() : pathFields(scope, rootFile);
  const components = componentsOf(scope);
  const document = objectFromEntries([
    ...Object.entries(without(root, ['paths', 'webhooks', 'components'])),
    ['paths', pathObject(build.paths, fields)],
    ...(build.webhooks.size > 0 ? [['webhooks', pathObject(build.webhooks, new Map())] as const] : []),
    ...(Object.keys(components).length > 0 ? [['components', components] as const] : []),
  ]);
  markGenerated(scope, document);
  return {
    document: without(order(document, 'openapi'), []),
    origins: scope.origins.freeze(),
    components: scope.components,
    ...placed,
  };
}
