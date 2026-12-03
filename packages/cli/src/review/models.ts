/**
 * Section 4 (AD §13.1): every changed model file with its version move (AD §7.1, `compare`'s `fileVersionMove`), its
 * fields added, removed, renamed, tightened and loosened (classified at the request and the response position), the history
 * entries the migrations recorded, the endpoints it reaches, and the endpoint files whose only change for it is the
 * reference version (the cascade, collapsed). A major version needs a code owner (AD §13.5).
 */
import {
  classifySchemaChange,
  fileVersionMove,
  worstClass,
  type ChangeClass,
  type ClassifiedChange,
} from '../compare/index.ts';
import { buildGraph, reach } from '../graph/index.ts';
import { filesOfKind, type Tree, type TreeFile } from '../layout/index.ts';
import { CHANGE_LISTS, type ChangeLists, type ModelFile } from '../revision/index.ts';
import { childPointer, optional, sortCodePoint } from '../util/index.ts';
import type { NodeEntry } from './entries.ts';
import type { ChangedFile } from './files.ts';
import { nameOf, type Renames } from './renames.ts';
import type { Side } from './side.ts';
import type { FieldChange, FieldKind, ModelItem, ModelMove, RecordedEntry } from './types.ts';

export interface ModelsInput {
  readonly files: readonly ChangedFile[];
  readonly renames: Renames;
  readonly nodes: readonly NodeEntry[];
  readonly base: Side;
  readonly head: Side;
}

const MODEL_KINDS: ReadonlySet<string> = new Set(['schema-model', 'example-model']);

function changeKey(change: ClassifiedChange): string {
  return `${change.pointer}\u0000${change.keyword}\u0000${change.action}`;
}

/**
 * Request class / response class → kind: a tightening breaks writers (requests), a loosening readers (responses) or
 * surprises them (risky); a deprecation is documentation with its own class.
 * `none`: the field is not part of data at that position (`readOnly` in requests, `writeOnly` in responses).
 */
const BY_CLASSES: ReadonlyMap<string, FieldKind> = new Map<string, FieldKind>([
  ['annotation/annotation', 'documentation'],
  ['annotation/none', 'documentation'],
  ['none/annotation', 'documentation'],
  ['breaking/non-breaking', 'tightened'],
  ['breaking/annotation', 'tightened'],
  ['breaking/none', 'tightened'],
  ['none/non-breaking', 'tightened'],
  ['non-breaking/breaking', 'loosened'],
  ['annotation/breaking', 'loosened'],
  ['non-breaking/none', 'loosened'],
  ['none/breaking', 'loosened'],
  ['non-breaking/risky', 'loosened'],
  ['annotation/risky', 'loosened'],
  ['none/risky', 'loosened'],
  ['deprecated/deprecated', 'documentation'],
  ['deprecated/none', 'documentation'],
  ['none/deprecated', 'documentation'],
]);

/** The kind a change has whatever its classes: a reference move, a property added, removed or excluded. */
function changeKind(change: ClassifiedChange): FieldKind | undefined {
  if (change.rule === 'reference-move') return 'reference';
  if (change.rule === 'property-exclusion') return change.after === false ? 'removed' : 'added';
  if (change.keyword === 'properties' && change.action !== 'replace')
    return change.action === 'add' ? 'added' : 'removed';
  return undefined;
}

function classAt(change: ClassifiedChange | undefined): string {
  return change?.class ?? 'none';
}

/** The kind of a field change from its classes at the request (`in`) and the response (`out`) position. */
export function fieldKind(request: ClassifiedChange | undefined, response: ClassifiedChange | undefined): FieldKind {
  const change = request ?? response;
  /* v8 ignore next -- a field change has a class at one position at least */
  if (change === undefined) return 'changed';
  return changeKind(change) ?? BY_CLASSES.get(`${classAt(request)}/${classAt(response)}`) ?? 'changed';
}

function keyed(changes: readonly ClassifiedChange[]): Map<string, ClassifiedChange> {
  return new Map(changes.map((change) => [changeKey(change), change]));
}

/** The field changes of a schema file's content, each with its request and response class. */
export function fieldChanges(before: TreeFile, after: TreeFile): FieldChange[] {
  const requests = keyed(classifySchemaChange(before.content, after.content, 'request'));
  const responses = keyed(classifySchemaChange(before.content, after.content, 'response'));
  return [...new Set([...requests.keys(), ...responses.keys()])].flatMap((key) => {
    const request = requests.get(key);
    const response = responses.get(key);
    const change = request ?? response;
    /* v8 ignore next -- every key comes from one of the two maps */
    if (change === undefined) return [];
    return [
      {
        pointer: change.pointer,
        kind: fieldKind(request, response),
        keyword: change.keyword,
        ...optional('request', request?.class),
        ...optional('response', response?.class),
        ...optional('before', change.before),
        ...optional('after', change.after),
      },
    ];
  });
}

/**
 * The change items of a history entry or a change group as `<list> <path>` (`rename <path> to <to>`, a file rename as
 * `rename file to <path>`; a created file as `new`, a copy as `new from <file>`).
 */
export function entryChanges(entry: ChangeLists & { readonly new?: true; readonly from?: string }): string[] {
  const created = entry.new === true ? [entry.from === undefined ? 'new' : `new from ${entry.from}`] : [];
  const renames = (entry.rename ?? []).map((item) => `rename ${item.path === '' ? 'file' : item.path} to ${item.to}`);
  const items = CHANGE_LISTS.filter((list) => list !== 'rename').flatMap((list) =>
    (entry[list] ?? []).map((item) => `${list} ${item.path}`),
  );
  return [...created, ...renames, ...items];
}

function recorded(before: ModelFile | undefined, after: ModelFile | undefined): RecordedEntry[] {
  const known = new Set(before?.history.map((record) => record.version));
  return (after?.history ?? [])
    .filter((record) => !known.has(record.version))
    .map((record) => ({ version: record.version, tag: record.entry.tag, changes: entryChanges(record.entry) }));
}

function moveOf(file: ChangedFile, before: TreeFile | undefined, after: TreeFile | undefined): ModelMove {
  if (after === undefined) return 'deleted';
  if (before === undefined) return 'new';
  if (file.formattingOnly) return 'none';
  const role = after.kind === 'example-model' ? 'example' : 'model';
  return fileVersionMove({ role, before: before.content, after: after.content }).move;
}

class Reach {
  readonly #cache = new Map<Tree, ReadonlyMap<string, readonly string[]>>();

  /** operationIds of the endpoints of `tree` that reach `file`. */
  endpoints(tree: Tree | undefined, file: string): string[] {
    /* v8 ignore next -- a side with model files has a tree */
    if (tree === undefined) return [];
    let map = this.#cache.get(tree);
    if (map === undefined) {
      map = reach(tree, buildGraph(tree));
      this.#cache.set(tree, map);
    }
    const reached = new Set(map.get(file) ?? []);
    return filesOfKind(tree, 'endpoint')
      .filter((endpoint) => reached.has(endpoint.path))
      .map(nameOf);
  }
}

function cascadeOf(nodes: readonly NodeEntry[], file: string): string[] {
  const users = nodes.filter((node) => node.role === 'ref-move' && node.kind === 'endpoint' && node.target === file);
  return sortCodePoint([...new Set(users.map((node) => node.file))]);
}

interface Sides {
  readonly before?: TreeFile;
  readonly after?: TreeFile;
  readonly from?: string;
}

/** The key renames the range's new history entries recorded: old pointer → new key. */
export function recordedRenames(before: ModelFile | undefined, after: ModelFile | undefined): Map<string, string> {
  const known = new Set(before?.history.map((record) => record.version));
  const renames = (after?.history ?? [])
    .filter((record) => !known.has(record.version))
    .flatMap((record) => record.entry.rename ?? [])
    .filter((item) => item.path !== '');
  return new Map(renames.map((item) => [item.path, item.to]));
}

function worstOf(...classes: (ChangeClass | undefined)[]): ChangeClass | undefined {
  return worstClass(classes.filter((value) => value !== undefined));
}

/**
 * A recorded key rename shows as one `renamed` field instead of the removal and the addition the content comparison
 * sees, with the worse class of the two at each position.
 */
export function withRenames(fields: readonly FieldChange[], renames: ReadonlyMap<string, string>): FieldChange[] {
  let out = [...fields];
  for (const [from, to] of renames) {
    const target = childPointer(from.slice(0, from.lastIndexOf('/')), to);
    const removed = out.find((field) => field.pointer === from && field.kind === 'removed');
    const added = out.find((field) => field.pointer === target && field.kind === 'added');
    if (removed === undefined || added === undefined) continue;
    const merged: FieldChange = {
      pointer: from,
      kind: 'renamed',
      keyword: removed.keyword,
      to,
      ...optional('request', worstOf(removed.request, added.request)),
      ...optional('response', worstOf(removed.response, added.response)),
    };
    out = out.flatMap((field) => (field === removed ? [merged] : field === added ? [] : [field]));
  }
  return out;
}

function fieldsOf(file: ChangedFile, sides: Sides): FieldChange[] {
  const { before, after } = sides;
  if (file.formattingOnly || before === undefined || after?.kind !== 'schema-model') return [];
  return withRenames(fieldChanges(before, after), recordedRenames(before.model, after.model));
}

/** Name, status and versions of a model item. */
function identity(file: ChangedFile, sides: Sides) {
  const { before, after, from } = sides;
  const shown = after ?? before;
  return {
    ...optional('name', shown?.name),
    status: from === undefined ? file.status : ('renamed' as const),
    ...optional('from', from),
    ...optional('before', before?.model?.version),
    ...optional('after', after?.model?.version),
  };
}

function modelItem(input: ModelsInput, file: ChangedFile, sides: Sides, reached: Reach): ModelItem {
  const move = moveOf(file, sides.before, sides.after);
  const tree = sides.after === undefined ? input.base.tree : input.head.tree;
  return {
    id: `model:${file.path}`,
    file: file.path,
    ...identity(file, sides),
    move,
    codeOwner: move === 'major',
    fields: fieldsOf(file, sides),
    recorded: recorded(sides.before?.model, sides.after?.model),
    endpoints: reached.endpoints(tree, file.path),
    cascade: cascadeOf(input.nodes, file.path),
  };
}

export function modelsSection(input: ModelsInput): ModelItem[] {
  const renamedFrom = new Set(input.renames.models.values());
  const byPath = new Map(input.files.map((file) => [file.path, file]));
  const reached = new Reach();
  return input.files
    .filter((file) => MODEL_KINDS.has(file.kind) && !renamedFrom.has(file.path))
    .map((file) => {
      const from = input.renames.models.get(file.path);
      const before = from === undefined ? file.before?.tree : byPath.get(from)?.before?.tree;
      return modelItem(
        input,
        file,
        { ...optional('before', before), ...optional('after', file.after?.tree), ...optional('from', from) },
        reached,
      );
    });
}
