/**
 * Copy groups and response groups (AD §5.6, §13.1 section 5): the inline schemas of endpoint files with the same
 * `x-aspec-schema` marker (isolated-mode copies) and the responses with the same `x-aspec-response` marker. A change
 * most members made is shown once with the member list; members that changed differently are shown separately and
 * members not updated are listed. A member's change leaves out the nested marked schemas (they are groups of their own).
 */
import { filesOfKind, type Tree } from '../layout/index.ts';
import {
  canonicalJson,
  childPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  optional,
  pushTo,
  sortCodePoint,
  type Json,
} from '../util/index.ts';
import { isVersionMove } from './entries.ts';
import { diffValues, isUnder } from './nodes.ts';
import type { GroupChange, GroupItem, Member, NodeEdit } from './types.ts';

type GroupKind = 'copy' | 'response';

const MARKER_KINDS: readonly (readonly [string, GroupKind])[] = [
  ['x-aspec-schema', 'copy'],
  ['x-aspec-response', 'response'],
];

interface Marked {
  readonly id: string;
  readonly kind: GroupKind;
  readonly name: string;
  readonly member: Member;
  readonly value: Json;
}

export interface Groups {
  readonly items: readonly GroupItem[];
  /** The listed group whose innermost marked node holds this pointer of an endpoint file, if any */
  claim(file: string, pointer: string): string | undefined;
}

function markersOf(value: Json): (readonly [GroupKind, string])[] {
  if (!isJsonObject(value)) return [];
  return MARKER_KINDS.flatMap(([key, kind]) => {
    const name = getProp(value, key);
    return isString(name) ? [[kind, name] as const] : [];
  });
}

function walk(value: Json, pointer: string, visit: (pointer: string, value: Json) => void): void {
  visit(pointer, value);
  if (isJsonArray(value)) value.forEach((child, index) => walk(child, childPointer(pointer, index), visit));
  else if (isJsonObject(value))
    for (const [key, child] of Object.entries(value)) walk(child, childPointer(pointer, key), visit);
}

/** Every marked node of the endpoint files of a tree; `moved` maps renamed endpoint files to their new path. */
function markedNodes(tree: Tree | undefined, moved: ReadonlyMap<string, string>): Marked[] {
  const out: Marked[] = [];
  for (const file of tree === undefined ? [] : filesOfKind(tree, 'endpoint')) {
    const path = moved.get(file.path) ?? file.path;
    walk(file.value, '', (pointer, value) => {
      for (const [kind, name] of markersOf(value)) {
        const member = { file: path, pointer, ...optional('operationId', file.name) };
        out.push({ id: `group:${kind}:${name}`, kind, name, member, value });
      }
    });
  }
  return out;
}

function memberKey(member: Member): string {
  return `${member.file}#${member.pointer}`;
}

/** Nested marked schemas are not entered: their changes belong to their own group. */
function skipNested(pointer: string, before: Json, after: Json): boolean {
  return pointer !== '' && markersOf(before).length > 0 && markersOf(after).length > 0;
}

interface Built {
  readonly change?: GroupChange;
  readonly diverging: GroupChange[];
  readonly notUpdated: Member[];
}

function partition(changed: readonly { member: Member; edits: readonly NodeEdit[] }[]): GroupChange[] {
  const bySignature = new Map<string, { members: Member[]; edits: readonly NodeEdit[] }>();
  for (const { member, edits } of changed) {
    const signature = canonicalJson(edits);
    const found = bySignature.get(signature);
    if (found === undefined) bySignature.set(signature, { members: [member], edits });
    else found.members.push(member);
  }
  return [...bySignature.values()].sort((a, b) => b.members.length - a.members.length);
}

function compare(before: ReadonlyMap<string, Marked>, after: ReadonlyMap<string, Marked>, keys: readonly string[]) {
  const changed: { member: Member; edits: NodeEdit[] }[] = [];
  const unchanged: Member[] = [];
  for (const key of keys) {
    const left = before.get(key);
    const right = after.get(key);
    if (left === undefined || right === undefined) continue;
    const edits = diffValues(left.value, right.value, { skip: skipNested }).filter((edit) => !isVersionMove(edit));
    if (edits.length === 0) unchanged.push(right.member);
    else changed.push({ member: right.member, edits });
  }
  const [change, ...diverging] = partition(changed);
  const built: Built = { ...optional('change', change), diverging, notUpdated: change === undefined ? [] : unchanged };
  return built;
}

function groupItem(
  first: Marked,
  sides: { before: readonly Marked[]; after: readonly Marked[] },
): GroupItem | undefined {
  const before = new Map(sides.before.map((marked) => [memberKey(marked.member), marked]));
  const after = new Map(sides.after.map((marked) => [memberKey(marked.member), marked]));
  const keys = [...new Set([...before.keys(), ...after.keys()])];
  if (keys.length < 2) return undefined;
  const built = compare(before, after, keys);
  const added = [...after.values()].filter((marked) => !before.has(memberKey(marked.member))).map((m) => m.member);
  const removed = [...before.values()].filter((marked) => !after.has(memberKey(marked.member))).map((m) => m.member);
  if (built.change === undefined && added.length === 0 && removed.length === 0) return undefined;
  return { id: first.id, kind: first.kind, name: first.name, ...built, added, removed };
}

function byId(marked: readonly Marked[]): Map<string, Marked[]> {
  const out = new Map<string, Marked[]>();
  for (const item of marked) pushTo(out, item.id, item);
  return out;
}

/**
 * The changed copy and response groups between two trees; `moved` maps the base path of a renamed or moved endpoint
 * file to its head path, so its members pair up.
 */
export function buildGroups(
  base: Tree | undefined,
  head: Tree | undefined,
  moved: ReadonlyMap<string, string>,
): Groups {
  const before = markedNodes(base, moved);
  const after = markedNodes(head, new Map());
  const left = byId(before);
  const right = byId(after);
  const firsts = new Map<string, Marked>();
  for (const marked of [...after, ...before]) if (!firsts.has(marked.id)) firsts.set(marked.id, marked);
  const items = sortCodePoint([...firsts.values()], (marked) => marked.id).flatMap((first) => {
    const item = groupItem(first, { before: left.get(first.id) ?? [], after: right.get(first.id) ?? [] });
    return item === undefined ? [] : [item];
  });
  const listed = new Set(items.map((item) => item.id));
  const nodes = new Map<string, Marked[]>();
  const deepest = [...before, ...after].sort((a, b) => b.member.pointer.length - a.member.pointer.length);
  for (const marked of deepest) pushTo(nodes, marked.member.file, marked);
  return {
    items,
    claim(file, pointer) {
      const inner = nodes.get(file)?.find((marked) => isUnder(pointer, marked.member.pointer));
      return inner !== undefined && listed.has(inner.id) ? inner.id : undefined;
    },
  };
}
