/**
 * Renames and moves (AD §13.1 section 7): an endpoint whose `operationId` (file name) changed on the same route, an
 * endpoint moved to another route, and a model file renamed (its history moves with it, AD §6.5).
 */
import { formatRoute, routeKey, type TreeFile } from '../layout/index.ts';
import { historyEntryJson, type HistoryRecord } from '../revision/index.ts';
import { deepEqual, zip } from '../util/index.ts';
import type { ChangedFile } from './files.ts';
import type { RenameItem } from './types.ts';

export interface Renames {
  readonly items: readonly RenameItem[];
  /** Renamed model files: head path → base path */
  readonly models: ReadonlyMap<string, string>;
}

interface Pair {
  readonly from: TreeFile;
  readonly to: TreeFile;
}

function treeFiles(files: readonly ChangedFile[], side: 'before' | 'after', kinds: readonly string[]): TreeFile[] {
  return files.flatMap((file) => {
    const tree = file.status === (side === 'before' ? 'removed' : 'added') ? file[side]?.tree : undefined;
    return tree !== undefined && kinds.includes(tree.kind) ? [tree] : [];
  });
}

/** Pairs each removed file with the first unpaired added file that matches it. */
function pairs(removed: readonly TreeFile[], added: readonly TreeFile[], match: (a: TreeFile, b: TreeFile) => boolean) {
  const taken = new Set<string>();
  return removed.flatMap((from): Pair[] => {
    const to = added.find((candidate) => !taken.has(candidate.path) && match(from, candidate));
    if (to === undefined) return [];
    taken.add(to.path);
    return [{ from, to }];
  });
}

function keyOf(file: TreeFile): string | undefined {
  return file.route === undefined ? undefined : routeKey(file.route);
}

function routeText(file: TreeFile): string {
  /* v8 ignore next -- endpoint files have a route */
  return file.route === undefined ? file.path : formatRoute(file.route);
}

function endpointItem(kind: 'operation' | 'endpoint-move', pair: Pair): RenameItem {
  const label = kind === 'operation' ? nameOf : routeText;
  return {
    id: `rename:${kind}:${pair.to.path}`,
    kind,
    from: label(pair.from),
    to: label(pair.to),
    fromFile: pair.from.path,
    toFile: pair.to.path,
    breakingForClients: true,
  };
}

function sameRecord(pair: readonly [HistoryRecord, HistoryRecord]): boolean {
  const [left, right] = pair;
  return left.version === right.version && deepEqual(historyEntryJson(left.entry), historyEntryJson(right.entry));
}

/** The base file's history is the start of the head file's: the history moved with the file (AD §6.5). */
function sameHistory(from: TreeFile, to: TreeFile): boolean {
  const before = from.model?.history ?? [];
  const after = to.model?.history ?? [];
  return before.length > 0 && before.length <= after.length && zip(before, after).every(sameRecord);
}

/** The decoded file name (`operationId`, component name), else the path. */
export function nameOf(file: TreeFile): string {
  return file.name ?? file.path;
}

function modelItem(pair: Pair): RenameItem {
  const from = nameOf(pair.from);
  const to = nameOf(pair.to);
  return {
    id: `rename:model:${pair.to.path}`,
    kind: 'model',
    from,
    to,
    fromFile: pair.from.path,
    toFile: pair.to.path,
    breakingForClients: from !== to,
  };
}

function movedInPlace(files: readonly ChangedFile[]): RenameItem[] {
  return files.flatMap((file) => {
    const from = file.before?.tree;
    const to = file.after?.tree;
    if (from?.route === undefined || to?.route === undefined) return [];
    return formatRoute(from.route) === formatRoute(to.route) ? [] : [endpointItem('endpoint-move', { from, to })];
  });
}

/** The renames and moves among the changed files. */
export function detectRenames(files: readonly ChangedFile[]): Renames {
  const endpoints = ['endpoint'];
  const removed = treeFiles(files, 'before', endpoints);
  const added = treeFiles(files, 'after', endpoints);
  const renamed = pairs(removed, added, (a, b) => keyOf(a) !== undefined && keyOf(a) === keyOf(b) && a.name !== b.name);
  const moved = pairs(removed, added, (a, b) => a.name === b.name && keyOf(a) !== keyOf(b));
  const modelKinds = ['schema-model', 'example-model'];
  const models = pairs(treeFiles(files, 'before', modelKinds), treeFiles(files, 'after', modelKinds), sameHistory);
  const items = [
    ...renamed.map((pair) => endpointItem('operation', pair)),
    ...moved.map((pair) => endpointItem('endpoint-move', pair)),
    ...movedInPlace(files),
    ...models.map(modelItem),
  ];
  return { items, models: new Map(models.map((pair) => [pair.to.path, pair.from.path])) };
}
