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

function extraEntry(path: string, bytes: Uint8Array): SideFile {
  const parsed = parseYamlBytes(bytes, { file: path });
  return { bytes, kind: extraKind(path), ...(parsed.ok ? { value: parsed.value } : {}) };
}

/** Every file of a side the diff compares, by path. */
export function sideFiles(side: Side): ReadonlyMap<string, SideFile> {
  const out = new Map<string, SideFile>();
  for (const file of side.tree?.files.values() ?? []) out.set(file.path, treeEntry(file));
  for (const [path, bytes] of side.extra) out.set(path, extraEntry(path, bytes));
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

/** The files that differ between the two sides, in path order. */
export function changedFiles(base: Side, head: Side): ChangedFile[] {
  const before = sideFiles(base);
  const after = sideFiles(head);
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort(codePointCompare);
  return paths.flatMap((path) => {
    const left = before.get(path);
    const right = after.get(path);
    if (left !== undefined && right !== undefined && Buffer.compare(left.bytes, right.bytes) === 0) return [];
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
