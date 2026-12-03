/**
 * Section 3 (AD §13.1): manifest changes by area (lint severities, thresholds and exceptions, `sharing`, `change`
 * patterns, bundle stripping) and marker changes (`x-aspec-schema`, `x-aspec-response`) that move a node out of or into
 * a group. Policy changes need a code owner (`policyApprovalRequired`, AD §13.5).
 */
import { MANIFEST_FILE } from '../layout/index.ts';
import { optional, type Json } from '../util/index.ts';
import type { NodeEntry } from './entries.ts';
import type { ChangedFile } from './files.ts';
import { diffValues } from './nodes.ts';
import type { PolicyArea, PolicyItem } from './types.ts';

const AREAS: ReadonlyMap<string, PolicyArea> = new Map<string, PolicyArea>([
  ['lint', 'lint'],
  ['sharing', 'sharing'],
  ['change', 'change'],
]);

/** The policy area of a manifest pointer. */
export function areaOf(pointer: string): PolicyArea {
  const [, first = '', second] = pointer.split('/');
  if (first === 'bundle' && second === 'stripExtensions') return 'bundle.stripExtensions';
  return AREAS.get(first) ?? 'other';
}

/** The manifest edits: every leaf that changed (a whole manifest added or removed is listed by top-level key). */
export function manifestEdits(file: ChangedFile | undefined) {
  if (file === undefined || file.formattingOnly) return [];
  return diffValues(file.before?.value ?? {}, file.after?.value ?? {});
}

function manifestItem(edit: { pointer: string; before?: Json; after?: Json }): PolicyItem {
  const area = areaOf(edit.pointer);
  return {
    id: `policy:manifest:${edit.pointer}`,
    type: 'manifest',
    file: MANIFEST_FILE,
    pointer: edit.pointer,
    area,
    ...optional('before', edit.before),
    ...optional('after', edit.after),
    approvalRequired: area !== 'other',
  };
}

const MARKER_TYPES = { add: 'marker-added', remove: 'marker-removed', replace: 'marker-changed' } as const;

function markerItem(node: NodeEntry): PolicyItem {
  return {
    id: `policy:marker:${node.file}#${node.pointer}`,
    type: MARKER_TYPES[node.action],
    file: node.file,
    pointer: node.pointer,
    area: 'marker',
    ...optional('before', node.before),
    ...optional('after', node.after),
    approvalRequired: node.action !== 'add',
  };
}

export function policySection(files: readonly ChangedFile[], nodes: readonly NodeEntry[]): PolicyItem[] {
  const manifest = manifestEdits(files.find((file) => file.kind === 'manifest')).map(manifestItem);
  const markers = nodes.filter((node) => node.role === 'marker').map(markerItem);
  return [...manifest, ...markers];
}
