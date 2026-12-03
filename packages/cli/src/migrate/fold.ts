/**
 * Folding (MCD §9, the table of §9 step 2; shared by `capture`, `tidy` and `fix`): groups on the same file merge into
 * the first one unless a group between them depends on the order (copies the file, renames it), and changes on the same
 * node fold: `add`+`update` → `add`, `add`+`remove` → nothing, `add`+`rename` → `add` under the new name, a change
 * inside an added or updated value folds into the value, `update`+`update` → the last, `update`+`remove` → `remove`,
 * `remove`+`add` → `update`, `rename a→b`+`rename b→c` → `rename a→c`, changes on a `new: true` file with `content`
 * fold into the content, `new`+`delete` → nothing. A sequence that cannot be folded safely is left as it was; the
 * caller proves the result equivalent by applying both.
 */
import { childContext, type Context } from '../oas/index.ts';
import type { ChangeListName, ChangeLists } from '../revision/index.ts';
import { formatPointer, optional, parsePointer, type Json } from '../util/index.ts';
import { applyChange } from './replay.ts';
import type { ChangeGroup } from './types.ts';

/** One change as a fold step: `value` is `null` and `to` empty where the list has none. */
interface Op {
  readonly list: ChangeListName;
  readonly path: readonly string[];
  readonly value: Json;
  readonly to: string;
  readonly note?: string;
}

/** The content context of a file at the start of the migration, or of a file a group creates. */
export type ContextOf = (group: ChangeGroup) => Context | undefined;

function segmentsOf(path: string): readonly string[] {
  /* v8 ignore next -- paths of parsed migrations are JSON Pointers */
  return parsePointer(path) ?? [];
}

function noteOf(item: { readonly note?: string }): { note?: string } {
  return optional('note', item.note);
}

function opOf(list: ChangeListName, item: { path: string; value?: Json; to?: string; note?: string }): Op {
  /* v8 ignore next -- value items have a value and rename items a target; the defaults stand for the others */
  return { list, path: segmentsOf(item.path), value: item.value ?? null, to: item.to ?? '', ...noteOf(item) };
}

function opsOf(group: ChangeLists): Op[] {
  return [
    ...(group.rename ?? []).map((item) => opOf('rename', item)),
    ...(group.remove ?? []).map((item) => opOf('remove', item)),
    ...(group.update ?? []).map((item) => opOf('update', item)),
    ...(group.add ?? []).map((item) => opOf('add', item)),
  ];
}

/** The change item of an op (for the path engine). */
function itemOf(op: Op, path: string): { path: string; value: Json; to: string } {
  return { path, value: op.value, to: op.to };
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((segment, index) => b[index] === segment);
}

/** Whether `a` is a proper ancestor of `b`. */
function above(a: readonly string[], b: readonly string[]): boolean {
  return a.length < b.length && a.every((segment, index) => b[index] === segment);
}

function renamedPath(op: Op): readonly string[] {
  return [...op.path.slice(0, -1), op.to];
}

function appends(op: Op): boolean {
  return op.path.at(-1) === '-';
}

/** The context of the node at `path` below a root context (segments only; the leaf refined by its value). */
function contextAlong(root: Context, path: readonly string[], leaf: Json): Context {
  let context = root;
  for (const [index, segment] of path.entries())
    context = childContext(context, segment, index === path.length - 1 ? leaf : {});
  return context;
}

/** Folds `op` into the value of an ancestor `add`/`update`; `false` when it does not apply there. */
function intoValue(target: { ops: Op[]; at: number; root: Context }, op: Op): boolean {
  const host = target.ops[target.at];
  /* v8 ignore next -- the caller found the host at this index */
  if (host === undefined) return false;
  const context = contextAlong(target.root, host.path, host.value);
  const item = itemOf(op, formatPointer(op.path.slice(host.path.length)));
  const applied = applyChange(host.value, context, { list: op.list, item });
  if (!applied.ok) return false;
  target.ops[target.at] = { ...host, value: applied.value };
  return true;
}

type Folder = (ops: Op[], at: number, op: Op) => boolean;

/** Same node, by the earlier op's list. */
const SAME_NODE: Readonly<Record<ChangeListName, Folder>> = {
  add: (ops, at, op) => {
    const prior = ops[at];
    /* v8 ignore next -- the caller found it */
    if (prior === undefined) return false;
    if (op.list === 'update') ops[at] = { ...prior, value: op.value };
    else if (op.list === 'remove') ops.splice(at, 1);
    else if (op.list === 'rename') ops[at] = { ...prior, path: renamedPath(op) };
    else return false;
    return true;
  },
  update: (ops, at, op) => {
    const prior = ops[at];
    /* v8 ignore next -- the caller found it */
    if (prior === undefined) return false;
    if (op.list === 'update') ops[at] = { ...prior, value: op.value };
    else if (op.list === 'remove') ops[at] = { ...prior, list: 'remove', value: null };
    else if (op.list === 'rename') {
      ops[at] = { ...prior, path: renamedPath(op) };
      ops.splice(at, 0, op);
    } else return false;
    return true;
  },
  remove: (ops, at, op) => {
    const prior = ops[at];
    /* v8 ignore next -- the caller found it */
    if (prior === undefined || op.list !== 'add') return false;
    ops[at] = { ...prior, list: 'update', value: op.value };
    return true;
  },
  /* v8 ignore next -- same-node folds look up non-rename ops; ontoRenamed handles renames */
  rename: () => false,
};

/** An op on the node an earlier rename produced. */
function ontoRenamed(ops: Op[], at: number, op: Op): boolean {
  const prior = ops[at];
  /* v8 ignore next -- the caller found it */
  if (prior === undefined) return false;
  if (op.list === 'rename') ops[at] = { ...prior, to: op.to };
  else if (op.list === 'remove') ops[at] = { ...prior, list: 'remove', to: '' };
  else ops.push(op);
  return true;
}

function dropBelow(ops: Op[], path: readonly string[]): void {
  for (let index = ops.length - 1; index >= 0; index--) {
    const item = ops[index];
    if (item !== undefined && above(path, item.path)) ops.splice(index, 1);
  }
}

/** A rename after changes below the renamed node: those changes move under the new name, after the rename. */
function renameAfter(ops: Op[], op: Op): void {
  const target = renamedPath(op);
  let first = ops.length;
  for (const [index, item] of ops.entries()) {
    if (!above(op.path, item.path)) continue;
    ops[index] = { ...item, path: [...target, ...item.path.slice(op.path.length)] };
    first = Math.min(first, index);
  }
  ops.splice(first, 0, op);
}

/** An op on a node an earlier op already changed (`undefined` when there is none). */
function sameNode(ops: Op[], op: Op): boolean | undefined {
  if (appends(op)) return undefined;
  const same = ops.findIndex((item) => item.list !== 'rename' && samePath(item.path, op.path));
  const prior = ops[same];
  if (prior !== undefined) return SAME_NODE[prior.list](ops, same, op);
  const renamed = ops.findIndex((item) => item.list === 'rename' && samePath(renamedPath(item), op.path));
  if (renamed >= 0) return ontoRenamed(ops, renamed, op);
  return ops.some((item) => item.list === 'rename' && samePath(item.path, op.path)) ? false : undefined;
}

function foldOne(ops: Op[], op: Op, root: Context): boolean {
  const host = ops.findIndex(
    (item) => (item.list === 'add' || item.list === 'update') && !appends(item) && above(item.path, op.path),
  );
  if (host >= 0) return intoValue({ ops, at: host, root }, op);
  const folded = sameNode(ops, op);
  if (folded !== undefined) return folded;
  if (op.list === 'remove' || op.list === 'update') dropBelow(ops, op.path);
  if (op.list === 'rename') renameAfter(ops, op);
  else ops.push(op);
  return true;
}

/** Whether the folded ops are one change per node and the list order cannot break them. */
function valid(ops: readonly Op[]): boolean {
  const keyed = ops.filter((op) => !appends(op));
  const paths = new Map<string, ChangeListName>();
  for (const op of keyed) {
    const key = formatPointer(op.path);
    if (paths.has(key) && paths.get(key) !== op.list) return false;
    paths.set(key, op.list);
  }
  const targets = ops.filter((op) => op.list === 'rename').map((op) => formatPointer(renamedPath(op)));
  const creates = (target: string) => paths.get(target) === 'add' || paths.get(target) === 'remove';
  return targets.every((target) => !creates(target));
}

function listsOf(ops: readonly Op[]): ChangeLists {
  const pick = (list: ChangeListName) => ops.filter((op) => op.list === list);
  const item = (op: Op) => ({ path: formatPointer(op.path), ...optional('note', op.note) });
  const rename = pick('rename').map((op) => ({ ...item(op), to: op.to }));
  const remove = pick('remove').map(item);
  const update = pick('update').map((op) => ({ ...item(op), value: op.value }));
  const add = pick('add').map((op) => ({ ...item(op), value: op.value }));
  return {
    ...(rename.length > 0 ? { rename } : {}),
    ...(remove.length > 0 ? { remove } : {}),
    ...(update.length > 0 ? { update } : {}),
    ...(add.length > 0 ? { add } : {}),
  };
}

/** The ops of `group` folded onto those of `target`, or `undefined` when they cannot be folded safely. */
export function foldLists(target: ChangeLists, group: ChangeLists, root: Context): ChangeLists | undefined {
  const ops = opsOf(target);
  for (const op of opsOf(group)) if (!foldOne(ops, op, root)) return undefined;
  return valid(ops) ? listsOf(ops) : undefined;
}

/** A group's changes applied to a `new: true` group's content, or `undefined` when one does not apply. */
function intoContent(target: ChangeGroup, group: ChangeLists, root: Context): Json | undefined {
  /* v8 ignore next -- the caller checked that the target has content */
  let content = target.content ?? null;
  for (const op of opsOf(group)) {
    const applied = applyChange(content, root, { list: op.list, item: itemOf(op, formatPointer(op.path)) });
    if (!applied.ok) return undefined;
    content = applied.value;
  }
  return content;
}

function hasRootRename(group: ChangeGroup): boolean {
  return (group.rename ?? []).some((item) => item.path === '');
}

/** A group without its change lists. */
export function groupHead(group: ChangeGroup): ChangeGroup {
  return {
    file: group.file,
    ...(group.new === true ? { new: true } : {}),
    ...optional('from', group.from),
    ...optional('content', group.content),
    ...(group.delete === true ? { delete: true } : {}),
    ...optional('note', group.note),
  };
}

/** Merges `group` into `target` (same file); `undefined` when it cannot be merged. */
function merged(target: ChangeGroup, group: ChangeGroup, contextOf: ContextOf): ChangeGroup | undefined {
  const root = contextOf(target);
  if (root === undefined || hasRootRename(group)) return undefined;
  if (target.new === true && target.content !== undefined) {
    const content = intoContent(target, group, root);
    return content === undefined ? undefined : { ...groupHead(target), content };
  }
  const lists = foldLists(target, group, root);
  return lists === undefined ? undefined : { ...groupHead(target), ...lists };
}

/** Files whose open slot a group closes: it copies them or moves them. */
function closes(group: ChangeGroup): string[] {
  const moved = (group.rename ?? []).filter((item) => item.path === '').flatMap((item) => [group.file, item.to]);
  return [...(group.from === undefined ? [] : [group.from]), ...moved];
}

/** Folds the groups of a migration (MCD §9 steps 1–2). */
export function foldGroups(changes: readonly ChangeGroup[], contextOf: ContextOf): ChangeGroup[] {
  const folding: Folding = { out: [], slots: new Map(), contextOf };
  for (const group of changes) if (!deleteInto(folding, group) && !mergeInto(folding, group)) open(folding, group);
  return folding.out.flatMap((group) => (group === undefined ? [] : [group]));
}

interface Folding {
  readonly out: (ChangeGroup | undefined)[];
  /** The group later groups on a file merge into, by file */
  readonly slots: Map<string, number>;
  readonly contextOf: ContextOf;
}

function slotOf(folding: Folding, file: string): { at: number; target: ChangeGroup } | undefined {
  const at = folding.slots.get(file);
  const target = at === undefined ? undefined : folding.out[at];
  return at === undefined || target === undefined ? undefined : { at, target };
}

/** `delete: true` after changes: the changes go (with a `new: true` group, both go). */
function deleteInto(folding: Folding, group: ChangeGroup): boolean {
  const slot = group.delete === true ? slotOf(folding, group.file) : undefined;
  if (slot === undefined || hasRootRename(slot.target)) return false;
  const note = optional('note', slot.target.note);
  folding.out[slot.at] = slot.target.new === true ? undefined : { file: group.file, delete: true, ...note };
  folding.slots.delete(group.file);
  return true;
}

function mergeInto(folding: Folding, group: ChangeGroup): boolean {
  const slot = group.new === true || group.delete === true ? undefined : slotOf(folding, group.file);
  const next = slot === undefined ? undefined : merged(slot.target, group, folding.contextOf);
  if (slot === undefined || next === undefined) return false;
  folding.out[slot.at] = next;
  return true;
}

/** A group that starts its own slot (or closes the file's, for a delete or a move). */
function open(folding: Folding, group: ChangeGroup): void {
  for (const file of closes(group)) folding.slots.delete(file);
  folding.out.push(group);
  if (group.delete === true || hasRootRename(group)) folding.slots.delete(group.file);
  else folding.slots.set(group.file, folding.out.length - 1);
}
