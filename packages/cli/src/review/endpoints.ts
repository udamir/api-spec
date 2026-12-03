/**
 * Section 6 (AD §13.1): every endpoint whose resolved contract changed, with each classified change in API context,
 * its new endpoint versions (`x-aspec-versions` lines), deprecation or removal, and the changed groups it belongs to.
 * Endpoint files that changed without a contract change (reference and version lines only) are `tree-only` items
 * (`files-only` when a side does not bundle). Document-level changes (`openapi.yaml`, security schemes) form one item;
 * an `openapi.yaml` whose only change is the derived route index is listed apart (`index`), as no document change.
 */
import type { ClassifiedChange, EndpointChanges } from '../compare/index.ts';
import { filesOfKind, formatRoute, nameOfFile, routeKey, type Tree, type TreeFile } from '../layout/index.ts';
import { getAtPointer, isString, optional, pushTo, sortCodePoint } from '../util/index.ts';
import type { ChangedFile } from './files.ts';
import type { Groups } from './groups.ts';
import type { Side } from './side.ts';
import { apiChange } from './text.ts';
import type { DocumentItem, EndpointItem, GroupItem } from './types.ts';

export interface EndpointsInput {
  readonly api: readonly EndpointChanges[];
  readonly document: readonly ClassifiedChange[];
  readonly files: readonly ChangedFile[];
  readonly base: Side;
  readonly head: Side;
  readonly groups: Groups;
  /** Both sides bundled: endpoint files without API changes are `tree-only`, otherwise `files-only` */
  readonly bundled: boolean;
  /** Document files whose only changed nodes are the derived route index */
  readonly indexOnly: ReadonlySet<string>;
}

const ENDPOINT_KINDS: ReadonlySet<string> = new Set(['endpoint', 'endpoint-examples']);
const DOCUMENT_KINDS: ReadonlySet<string> = new Set(['openapi', 'security-scheme']);

function routeIndex(tree: Tree | undefined): Map<string, TreeFile> {
  const out = new Map<string, TreeFile>();
  for (const file of tree === undefined ? [] : filesOfKind(tree, 'endpoint'))
    if (file.route !== undefined) out.set(routeKey(file.route), file);
  return out;
}

/** The route key an endpoint or endpoint-example file belongs to (`file:<path>` when it has none). */
function ownerKey(file: TreeFile, tree: Tree | undefined): string {
  const endpoint = file.kind === 'endpoint' ? file : examplesOwner(file, tree);
  return endpoint?.route === undefined ? `file:${file.path}` : routeKey(endpoint.route);
}

/** The endpoint an `_examples/<operationId>.yaml` file belongs to. */
function examplesOwner(file: TreeFile, tree: Tree | undefined): TreeFile | undefined {
  /* v8 ignore next -- a side with changed files has a tree */
  const endpoints = tree === undefined ? [] : filesOfKind(tree, 'endpoint');
  return endpoints.find((candidate) => candidate.name === nameOfFile(file.path));
}

/** Changed endpoint and endpoint-example files by the route key they belong to. */
function changedOwners(input: EndpointsInput): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const file of input.files) {
    const owner = file.formattingOnly ? undefined : ownerOf(input, file);
    if (owner !== undefined) pushTo(out, owner, file.path);
  }
  return out;
}

function ownerOf(input: EndpointsInput, file: ChangedFile): string | undefined {
  const head = file.after?.tree;
  const tree = head ?? file.before?.tree;
  if (tree === undefined || !ENDPOINT_KINDS.has(tree.kind)) return undefined;
  return ownerKey(tree, head === undefined ? input.base.tree : input.head.tree);
}

function newVersions(before: TreeFile | undefined, after: TreeFile | undefined) {
  const known = new Set(before?.versions?.map((line) => line.version));
  return (after?.versions ?? [])
    .filter((line) => !known.has(line.version))
    .map((line) => ({ version: line.version, tag: line.tag }));
}

export interface SupersedeLinks {
  readonly supersedes?: string;
  readonly supersededBy?: string;
}

function link(file: TreeFile, key: string): string | undefined {
  const value = getAtPointer(file.value, `/${key}`);
  return isString(value) ? value : undefined;
}

/** The supersede links of an endpoint file (AD §9.6): `x-aspec-supersedes`, `x-aspec-superseded-by`. */
export function supersedeLinks(file: TreeFile | undefined): SupersedeLinks {
  return file === undefined
    ? {}
    : {
        ...optional('supersedes', link(file, 'x-aspec-supersedes')),
        ...optional('supersededBy', link(file, 'x-aspec-superseded-by')),
      };
}

/** Supersede links the change wrote: present at the head and not the same at the base. */
function newLinks(before: TreeFile | undefined, after: TreeFile | undefined): SupersedeLinks {
  const was = supersedeLinks(before);
  const now = supersedeLinks(after);
  return {
    ...optional('supersedes', now.supersedes === was.supersedes ? undefined : now.supersedes),
    ...optional('supersededBy', now.supersededBy === was.supersededBy ? undefined : now.supersededBy),
  };
}

function groupNames(groups: readonly GroupItem[], files: readonly string[]): string[] {
  const touched = (group: GroupItem): boolean =>
    [
      ...(group.change?.members ?? []),
      ...group.diverging.flatMap((change) => change.members),
      ...group.added,
      ...group.removed,
    ].some((member) => files.includes(member.file));
  return groups.filter(touched).map((group) => group.name);
}

interface Context {
  readonly input: EndpointsInput;
  readonly before: ReadonlyMap<string, TreeFile>;
  readonly after: ReadonlyMap<string, TreeFile>;
  readonly owners: ReadonlyMap<string, readonly string[]>;
}

function filesOf(context: Context, key: string): string[] {
  const own = [context.before.get(key)?.path, context.after.get(key)?.path].filter((path) => path !== undefined);
  return sortCodePoint([...new Set([...own, ...(context.owners.get(key) ?? [])])]);
}

function display(context: Context, key: string): { route: string; operationId?: string } {
  const file = context.after.get(key) ?? context.before.get(key);
  return { route: file?.route === undefined ? key : formatRoute(file.route), ...optional('operationId', file?.name) };
}

function apiItem(context: Context, changes: EndpointChanges): EndpointItem {
  const files = filesOf(context, changes.route);
  const shown = display(context, changes.route);
  return {
    id: `endpoint:${changes.route}`,
    route: shown.route,
    routeKey: changes.route,
    ...optional('operationId', shown.operationId),
    status: changes.status,
    class: changes.class,
    changes: changes.changes.map(apiChange),
    versions: newVersions(context.before.get(changes.route), context.after.get(changes.route)),
    ...newLinks(context.before.get(changes.route), context.after.get(changes.route)),
    groups: groupNames(context.input.groups.items, files),
    files,
  };
}

function fileItem(context: Context, key: string): EndpointItem {
  const files = filesOf(context, key);
  const shown = display(context, key);
  return {
    id: `endpoint:${key}`,
    route: shown.route,
    routeKey: key,
    ...optional('operationId', shown.operationId),
    status: context.input.bundled ? 'tree-only' : 'files-only',
    class: 'none',
    changes: [],
    versions: newVersions(context.before.get(key), context.after.get(key)),
    ...newLinks(context.before.get(key), context.after.get(key)),
    groups: groupNames(context.input.groups.items, files),
    files,
  };
}

function documentItem(input: EndpointsInput): DocumentItem | undefined {
  const changed = input.files
    .filter((file) => DOCUMENT_KINDS.has(file.kind) && !file.formattingOnly)
    .map((file) => file.path);
  if (changed.length === 0 && input.document.length === 0) return undefined;
  const index = changed.filter((path) => input.indexOnly.has(path));
  const files = changed.filter((path) => !index.includes(path));
  return { changes: input.document.map(apiChange), files, ...(index.length === 0 ? {} : { index }) };
}

/** The endpoint items in route order, and the document item. */
export function endpointsSection(input: EndpointsInput): { items: EndpointItem[]; document?: DocumentItem } {
  const context: Context = {
    input,
    before: routeIndex(input.base.tree),
    after: routeIndex(input.head.tree),
    owners: changedOwners(input),
  };
  const api = input.api.map((changes) => apiItem(context, changes));
  const covered = new Set(api.map((item) => item.routeKey));
  const rest = [...context.owners.keys()].filter((key) => !covered.has(key)).map((key) => fileItem(context, key));
  const items = sortCodePoint([...api, ...rest], (item) => item.routeKey);
  return { items, ...optional('document', documentItem(input)) };
}
