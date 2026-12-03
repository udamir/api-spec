/**
 * Recorded-change verification (AD §9.4, §11.2 step 2; RV-016): a tree compared with the tree a migration produces,
 * file by file, with the file, the first differing JSON Pointer and the expected and actual values there; members in
 * another order (the two key orders) and a missing or changed header with equal content are their own templates. The
 * inventory is RV-005 (`inventory`), not RV-016. Also the sequential replay used on the target branch and by
 * `--verify-history`.
 */
import { INVENTORY_FILE, type Layout, type ParseCache } from '../layout/index.ts';
import { createFinding, type Finding } from '../report/index.ts';
import type { FileStore } from '../store/index.ts';
import {
  childPointer,
  deepEqualOrdered,
  getProp,
  isJsonArray,
  isJsonObject,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { parseYamlBytes } from '../yaml/index.ts';
import { applyToBase, baseOfStore, sameBytes, type BaseTree, type Expected, type ExpectedOk } from './expected.ts';
import { changeAt, storeOfFiles } from './gate.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { isExpectedPath } from './state.ts';
import type { Migration } from './types.ts';

export interface Difference {
  readonly pointer: string;
  readonly expected?: Json;
  readonly actual?: Json;
  /** Only the order of an object's members differs; `expected` and `actual` are the two key orders */
  readonly order?: true;
}

function objectDifference(expected: JsonObject, actual: JsonObject, pointer: string): Difference | undefined {
  const keys = sortCodePoint(new Set([...Object.keys(expected), ...Object.keys(actual)]));
  for (const key of keys) {
    const found = firstDifference(getProp(expected, key), getProp(actual, key), childPointer(pointer, key));
    if (found !== undefined) return found;
  }
  /* v8 ignore next -- the objects differ (checked by the caller); with equal members their order does */
  if (Object.keys(expected).join('\u0000') === Object.keys(actual).join('\u0000')) return undefined;
  return { pointer, expected: Object.keys(expected), actual: Object.keys(actual), order: true };
}

function leaf(pointer: string, expected: Json | undefined, actual: Json | undefined): Difference {
  return { pointer, ...(expected === undefined ? {} : { expected }), ...(actual === undefined ? {} : { actual }) };
}

function arrayDifference(expected: readonly Json[], actual: readonly Json[], pointer: string): Difference {
  for (const [index, item] of expected.entries()) {
    const found = firstDifference(item, actual[index], childPointer(pointer, index));
    if (found !== undefined) return found;
  }
  /* v8 ignore next -- the arrays differ (checked by the caller) and have the same length, so an element differs */
  return leaf(pointer, expected, actual);
}

/** The first (deepest) node where two values differ, in key order; `undefined` when they are equal. */
export function firstDifference(
  expected: Json | undefined,
  actual: Json | undefined,
  pointer = '',
): Difference | undefined {
  if (expected === undefined || actual === undefined) return leaf(pointer, expected, actual);
  if (deepEqualOrdered(expected, actual)) return undefined;
  return containerDifference(expected, actual, pointer) ?? leaf(pointer, expected, actual);
}

function containerDifference(expected: Json, actual: Json, pointer: string): Difference | undefined {
  if (isJsonObject(expected) && isJsonObject(actual)) return objectDifference(expected, actual, pointer);
  if (isJsonArray(expected) && isJsonArray(actual) && expected.length === actual.length)
    return arrayDifference(expected, actual, pointer);
  return undefined;
}

function rv(
  rule: string,
  input: { template: string; file: string; pointer?: string; expected?: Json; actual?: Json },
): Finding {
  return createFinding(MIGRATE_REGISTRY.require(rule), {
    template: input.template,
    file: input.file,
    pointer: input.pointer ?? '',
    ...(input.expected === undefined ? {} : { expected: input.expected }),
    ...(input.actual === undefined ? {} : { actual: input.actual }),
    command: rule === 'RV-016' ? 'aspec migration capture' : 'aspec migration apply',
  });
}

function fileFinding(path: string, bytes: { expected: Uint8Array; actual: Uint8Array }, rule: string): Finding {
  const expected = parseYamlBytes(bytes.expected, { file: path });
  const actual = parseYamlBytes(bytes.actual, { file: path });
  if (!actual.ok) return rv(rule, { template: 'changed', file: path });
  const difference = firstDifference(expected.value, actual.value);
  if (difference === undefined)
    return rv(rule, { template: expected.hasHeader === actual.hasHeader ? 'changed' : 'header', file: path });
  return rv(rule, {
    template: difference.order === true ? 'order' : 'changed',
    file: path,
    pointer: difference.pointer,
    ...(difference.expected === undefined ? {} : { expected: difference.expected }),
    ...(difference.actual === undefined ? {} : { actual: difference.actual }),
  });
}

function pathFinding(
  path: string,
  pair: { expected: Uint8Array | undefined; actual: Uint8Array | undefined },
  rule: string,
): Finding | undefined {
  const { expected, actual } = pair;
  if (expected !== undefined && actual !== undefined && sameBytes(expected, actual)) return undefined;
  return rule === 'RV-017' ? rv(rule, { template: 'drift', file: path }) : unrecorded(path, pair);
}

function unrecorded(path: string, pair: { expected: Uint8Array | undefined; actual: Uint8Array | undefined }): Finding {
  const { expected, actual } = pair;
  const rule = 'RV-016';
  if (path === INVENTORY_FILE) return rv('RV-005', { template: 'inventory', file: path });
  if (expected === undefined) return rv(rule, { template: 'added', file: path });
  if (actual === undefined) return rv(rule, { template: 'removed', file: path });
  return fileFinding(path, { expected, actual }, rule);
}

/**
 * RV-016 (or RV-017 `drift`) for every file of `store` that differs from `files`; with `paths`, for those paths only
 * (the caller knows the others are equal: `files` then holds the expected bytes of those paths alone).
 */
export async function treeDifferences(input: {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly store: FileStore;
  readonly layout: Layout;
  readonly rule?: 'RV-016' | 'RV-017';
  readonly paths?: readonly string[];
}): Promise<Finding[]> {
  const rule = input.rule ?? 'RV-016';
  const paths = input.paths ?? (await comparedPaths(input));
  const findings: Finding[] = [];
  for (const path of paths) {
    const found = pathFinding(path, { expected: input.files.get(path), actual: await input.store.read(path) }, rule);
    if (found !== undefined) findings.push(found);
  }
  return findings;
}

/** The expected paths and the store's paths of the tree. */
async function comparedPaths(input: {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly store: FileStore;
  readonly layout: Layout;
}): Promise<string[]> {
  const listed = (await input.store.list()).filter((path) => isExpectedPath(path, input.layout));
  return sortCodePoint(new Set([...input.files.keys(), ...listed]));
}

/** RV-016 findings with the change that wrote the node, where computable. */
export function locatedChanges(findings: readonly Finding[], expected: ExpectedOk): Finding[] {
  return findings.map((item) => {
    const file = item.location.file;
    if (file === undefined || item.rule !== 'RV-016') return item;
    const version = expected.derived.state.get(file)?.model?.version;
    const change = changeAt(expected.applied.origins, {
      file,
      /* v8 ignore next -- RV-016 findings carry a pointer */
      pointer: item.location.pointer ?? '',
      ...(version === undefined ? {} : { version }),
    });
    return change === undefined ? item : { ...item, location: { ...item.location, change } };
  });
}

/** The base the next migration of a replay starts from: the result of the previous one. */
export async function baseOfExpected(expected: ExpectedOk, layout: Layout, cache?: ParseCache): Promise<BaseTree> {
  return baseOfStore(storeOfFiles(expected.files), layout, undefined, cache);
}

/** Applies migrations in sequence from a base (the target branch's check, `--verify-history`). */
export async function replay(input: {
  readonly base: BaseTree;
  readonly migrations: readonly { readonly file: string; readonly migration: Migration }[];
  readonly layout: Layout;
}): Promise<Expected | { readonly ok: true; readonly files: ReadonlyMap<string, Uint8Array>; readonly empty: true }> {
  let base = input.base;
  let last: Expected | undefined;
  // each step changes a few files: the others are parsed once for the whole replay (it reloaded every file per step)
  const cache: ParseCache = new Map();
  for (const { file, migration } of input.migrations) {
    last = applyToBase({ base, migration, file, layout: input.layout });
    if (!last.ok) return last;
    base = await baseOfExpected(last, input.layout, cache);
  }
  return last ?? { ok: true, files: base.files, empty: true };
}
