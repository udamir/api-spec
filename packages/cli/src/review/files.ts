/**
 * The changed files of a diff: every tree file plus the manifest, the inventory and the migration files, compared byte
 * for byte. A file whose bytes differ but whose parsed value is equal is a formatting-only change.
 */
import { INVENTORY_FILE, MANIFEST_FILE, type FileKind, type TreeFile } from '../layout/index.ts';
import { codePointCompare, deepEqual, optional, type Json } from '../util/index.ts';
import { parseYamlBytes } from '../yaml/index.ts';
import type { Side } from './side.ts';
import type { FileStatus } from './types.ts';

export type FileKindLabel = FileKind | 'manifest' | 'inventory' | 'migration';

export interface SideFile {
  readonly bytes: Uint8Array;
  readonly kind: FileKindLabel;
  readonly tree?: TreeFile;
  /** The parsed value, when the file parses */
  readonly value?: Json;
}

export interface ChangedFile {
  readonly path: string;
  readonly status: FileStatus;
  readonly kind: FileKindLabel;
  readonly before?: SideFile;
  readonly after?: SideFile;
  readonly formattingOnly: boolean;
}

function extraKind(path: string): FileKindLabel {
  if (path === MANIFEST_FILE) return 'manifest';
  return path === INVENTORY_FILE ? 'inventory' : 'migration';
}

function treeEntry(file: TreeFile): SideFile {
  return { bytes: file.bytes, kind: file.kind, tree: file, ...(file.parsed ? { value: file.value } : {}) };
}

/**
 * Parsed values of extra files by bytes object: consecutive sides of a changelog share the bytes of a blob, and the
 * inventory differs in every merged commit (each one was parsed as the head, then again as the next base).
 */
const VALUES = new WeakMap<Uint8Array, { readonly value?: Json }>();

function extraEntry(path: string, bytes: Uint8Array): SideFile {
  let known = VALUES.get(bytes);
  if (known === undefined) {
    const parsed = parseYamlBytes(bytes, { file: path });
    known = parsed.ok ? { value: parsed.value } : {};
    VALUES.set(bytes, known);
  }
  return { bytes, kind: extraKind(path), ...known };
}

/** A file of a side: its bytes now, its entry (with the parsed value) when it differs from the other side. */
interface LazyFile {
  readonly bytes: Uint8Array;
  readonly entry: () => SideFile;
}

/**
 * Every file of a side the diff compares, by path. Extra files (every migration file) are parsed only when they
 * differ: a changelog diffs every merged commit with its parent, and parsing every migration file of both sides each
 * time was quadratic in the number of migrations.
 */
function sideFiles(side: Side): ReadonlyMap<string, LazyFile> {
  const out = new Map<string, LazyFile>();
  for (const file of side.tree?.files.values() ?? [])
    out.set(file.path, { bytes: file.bytes, entry: () => treeEntry(file) });
  for (const [path, bytes] of side.extra) out.set(path, { bytes, entry: () => extraEntry(path, bytes) });
  return out;
}

function statusOf(before: SideFile | undefined, after: SideFile | undefined): FileStatus {
  if (before === undefined) return 'added';
  return after === undefined ? 'removed' : 'modified';
}

function formattingOnly(before: SideFile | undefined, after: SideFile | undefined): boolean {
  const left = before?.value;
  const right = after?.value;
  return left !== undefined && right !== undefined && deepEqual(left, right);
}

function sameFile(left: LazyFile | undefined, right: LazyFile | undefined): boolean {
  if (left === undefined || right === undefined) return false;
  return left.bytes === right.bytes || Buffer.compare(left.bytes, right.bytes) === 0;
}

/** The files that differ between the two sides, in path order. */
export function changedFiles(base: Side, head: Side): ChangedFile[] {
  const before = sideFiles(base);
  const after = sideFiles(head);
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort(codePointCompare);
  return paths.flatMap((path) => {
    if (sameFile(before.get(path), after.get(path))) return [];
    const left = before.get(path)?.entry();
    const right = after.get(path)?.entry();
    /* v8 ignore next -- the path comes from one of the two sides */
    const kind = (right ?? left)?.kind ?? 'unknown';
    return [
      {
        path,
        status: statusOf(left, right),
        kind,
        ...optional('before', left),
        ...optional('after', right),
        formattingOnly: formattingOnly(left, right),
      },
    ];
  });
}
