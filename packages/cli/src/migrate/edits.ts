/**
 * Tree edits of the fix planner (AD §11.4 step 2) applied to file bytes in memory, so `fix --write` can capture them
 * into the migration (step 3) like any edit of the tree: `add`, `replace` and `remove` at a file pointer, `rename` of
 * the file. The edited files are written as plain canonical YAML; capture only reads their values.
 */
import type { TreeEdit } from '../lint/index.ts';
import {
  formatPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  parsePointer,
  type Json,
} from '../util/index.ts';
import { parseYamlBytes, serializeYaml } from '../yaml/index.ts';
import { setAtPointer } from './state.ts';

const ENCODER = new TextEncoder();

function parentAndKey(pointer: string): { parent: string; key: string } | undefined {
  const segments = parsePointer(pointer);
  const key = segments?.at(-1);
  if (segments === undefined || key === undefined) return undefined;
  return { parent: formatPointer(segments.slice(0, -1)), key };
}

function nodeAt(value: Json, pointer: string): Json | undefined {
  let node: Json | undefined = value;
  /* v8 ignore next -- edit pointers are JSON Pointers */
  for (const segment of parsePointer(pointer) ?? []) {
    if (node === undefined) return undefined;
    if (isJsonArray(node)) node = node[Number(segment)];
    else node = isJsonObject(node) ? getProp(node, segment) : undefined;
  }
  return node;
}

function arrayWith(container: readonly Json[], key: string, edit: { child: Json | undefined }): Json | undefined {
  const index = key === '-' ? container.length : Number(key);
  if (!Number.isInteger(index) || index < 0 || index > container.length) return undefined;
  if (edit.child === undefined) return container.toSpliced(index, 1);
  return container.toSpliced(index, 0, edit.child);
}

function withChild(container: Json, key: string, edit: { child: Json | undefined }): Json | undefined {
  if (isJsonArray(container)) return arrayWith(container, key, edit);
  if (!isJsonObject(container)) return undefined;
  const kept = Object.entries(container).filter(([name]) => name !== key);
  return objectFromEntries(edit.child === undefined ? kept : [...kept, [key, edit.child]]);
}

function replaced(value: Json, edit: TreeEdit): Json | undefined {
  /* v8 ignore next -- replace edits carry a value */
  return nodeAt(value, edit.pointer) === undefined ? undefined : setAtPointer(value, edit.pointer, edit.value ?? null);
}

function childOf(edit: TreeEdit): Json | undefined {
  return edit.op === 'remove' ? undefined : (edit.value ?? null);
}

/** One edit applied to a value; `undefined` when its pointer does not fit the value. */
export function editValue(value: Json, edit: TreeEdit): Json | undefined {
  if (edit.op === 'replace') return replaced(value, edit);
  const at = parentAndKey(edit.pointer);
  const parent = at === undefined ? undefined : nodeAt(value, at.parent);
  if (at === undefined || parent === undefined) return undefined;
  const next = withChild(parent, at.key, { child: childOf(edit) });
  if (next === undefined) return undefined;
  return at.parent === '' ? next : setAtPointer(value, at.parent, next);
}

/** The files after the edits (a file rename moves the bytes); `undefined` when an edit does not apply. */
export function applyTreeEdits(
  files: ReadonlyMap<string, Uint8Array>,
  edits: readonly TreeEdit[],
): Map<string, Uint8Array> | undefined {
  const out = new Map(files);
  for (const edit of edits) {
    const bytes = out.get(edit.file);
    if (bytes === undefined) return undefined;
    if (edit.op === 'rename') {
      out.delete(edit.file);
      out.set(edit.to ?? edit.file, bytes);
      continue;
    }
    const parsed = parseYamlBytes(bytes, { file: edit.file });
    const value = parsed.ok ? editValue(parsed.value, edit) : undefined;
    if (value === undefined) return undefined;
    out.set(edit.file, ENCODER.encode(serializeYaml(value, { header: parsed.hasHeader })));
  }
  return out;
}
