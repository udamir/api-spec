/**
 * Comment-preserving edits of authored YAML (migrations, MCD §3 principle 6): set, insert and delete at a JSON Pointer
 * with `@aspec/yaml`'s `patch`, so every comment stays with the node it describes. The result is in canonical form
 * (the serializer's styles); an optional key-order plan (from `normalize`) reorders maps, moving each entry with its
 * comments, the comment above the first entry staying first. A generated-file header, when present, stays the first
 * line.
 */
import { patch, type Path, type PatchResult, type YamlEdit as PathEdit } from '@aspec/yaml';
import type { Finding } from '../report/index.ts';
import { formatPointer, isJsonObject, parsePointer, type Json } from '../util/index.ts';
import { hasHeader, stripHeader, withHeader } from './header.ts';
import { parseYaml } from './parse.ts';
import { SERIALIZER_OPTIONS } from './serialize.ts';

export type YamlEdit =
  /** Replace the node at the pointer, or add a map member that does not exist (at the end of the map). */
  | { readonly op: 'set'; readonly pointer: string; readonly value: Json }
  /** Add a node that must not exist: a map member (before the member `before`, else last) or an array element (`-` appends). */
  | { readonly op: 'insert'; readonly pointer: string; readonly value: Json; readonly before?: string }
  /** Remove a node that must exist, with its comments. */
  | { readonly op: 'delete'; readonly pointer: string };

export type EditFailure = 'parse' | 'bad-pointer' | 'missing' | 'exists' | 'not-container';

/** Ordered keys by map pointer; keys not listed keep their relative order after the listed ones. */
export type KeyOrderPlan = ReadonlyMap<string, readonly string[]>;

export type EditResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly index: number; readonly reason: EditFailure; readonly findings: readonly Finding[] };

export interface EditOptions {
  /** Computes the key order of the edited value (the canonical planner) */
  readonly order?: (value: Json) => KeyOrderPlan;
}

type Plan = (value: Json) => KeyOrderPlan;

const NO_KEYS: readonly string[] = [];

/** An edit by path (segments as written: `patch` reads an index or `-` of a sequence from its text). */
function pathEdit(edit: YamlEdit, path: readonly string[]): PathEdit {
  if (edit.op === 'delete') return { op: 'delete', path };
  if (edit.op === 'set') return { op: 'set', path, value: edit.value };
  const insert = { op: 'insert', path, value: edit.value } as const;
  return edit.before === undefined ? insert : { ...insert, before: edit.before };
}

/** The edits up to the first one whose pointer is not a pointer, and that one's index (-1 when all are pointers). */
function pathEdits(edits: readonly YamlEdit[]): { readonly paths: PathEdit[]; readonly bad: number } {
  const paths: PathEdit[] = [];
  for (const [index, edit] of edits.entries()) {
    const path = parsePointer(edit.pointer);
    if (path === undefined) return { paths, bad: index };
    paths.push(pathEdit(edit, path));
  }
  return { paths, bad: -1 };
}

/**
 * `patch`'s `keys` from a plan computed on the edited value: the writer asks for the root mapping first (parents
 * before children), and the plan is computed then, once. `planned` tells whether the root was a mapping.
 */
function lazyKeys(plan: Plan): { keys: (value: object, path: Path) => readonly string[]; planned: () => boolean } {
  let computed: KeyOrderPlan | undefined;
  const keys = (value: object, path: Path): readonly string[] => {
    if (path.length === 0 && isJsonObject(value)) computed = plan(value);
    return computed?.get(formatPointer(path)) ?? NO_KEYS;
  };
  return { keys, planned: () => computed !== undefined };
}

/** `patch` with the serializer's styles and the plan's key order. */
function patched(body: string, paths: readonly PathEdit[], plan: Plan | undefined): PatchResult {
  if (plan === undefined) return patch(body, paths, SERIALIZER_OPTIONS);
  const lazy = lazyKeys(plan);
  const result = patch(body, paths, { ...SERIALIZER_OPTIONS, keys: lazy.keys });
  if (!result.ok || lazy.planned()) return result;
  // the root is not a mapping: plan on the edited value, then write it again in that order
  const fixed = plan(parseYaml(result.text).value);
  return patch(body, paths, {
    ...SERIALIZER_OPTIONS,
    keys: (_value, path) => fixed.get(formatPointer(path)) ?? NO_KEYS,
  });
}

function failure(index: number, reason: EditFailure, findings: readonly Finding[] = []): EditResult {
  return { ok: false, index, reason, findings };
}

/** Applies edits in order (all or nothing) and returns the canonical text with comments kept. */
export function editYaml(text: string, edits: readonly YamlEdit[], options: EditOptions = {}): EditResult {
  const strict = parseYaml(text);
  if (!strict.ok) return failure(-1, 'parse', strict.findings);
  const { paths, bad } = pathEdits(edits);
  const result = patched(stripHeader(text), paths, options.order);
  if (!result.ok) return failure(result.index, result.reason);
  if (bad >= 0) return failure(bad, 'bad-pointer');
  return { ok: true, text: hasHeader(text) ? withHeader(result.text) : result.text };
}
