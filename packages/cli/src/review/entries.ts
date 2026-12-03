/**
 * The changed nodes of the changed files (the node level of the completeness ledger, AD §13.1): edits with a role that
 * tells the ledger which section explains them. Model files are compared by content (the version key moves), with one
 * entry for the version and one per history entry.
 */
import { historyJson, resolveReference, stripVersionFragment, type ModelFile } from '../revision/index.ts';
import { isString } from '../util/index.ts';
import type { ChangedFile, FileKindLabel, SideFile } from './files.ts';
import { diffValues, lastSegment } from './nodes.ts';
import type { Renames } from './renames.ts';
import type { NodeEdit } from './types.ts';

export type NodeRole = 'content' | 'version' | 'history' | 'versions' | 'ref-move' | 'marker' | 'route' | 'root-index';

export interface NodeEntry extends NodeEdit {
  readonly file: string;
  readonly kind: FileKindLabel;
  readonly role: NodeRole;
  /** The model file a reference moved to (a new version of it) */
  readonly target?: string;
}

export const MARKERS: readonly string[] = ['x-aspec-schema', 'x-aspec-response'];
const ROUTE_KEYS: readonly string[] = ['/x-aspec-endpoint', '/x-aspec-webhook'];

/** Whether an edit only changed the version of a `$ref` (a cascade line written by apply, AD §7.2). */
export function isVersionMove(edit: NodeEdit): boolean {
  const { before, after } = edit;
  if (lastSegment(edit.pointer) !== '$ref' || !isString(before) || !isString(after)) return false;
  return stripVersionFragment(before) === stripVersionFragment(after);
}

/** The file a moved reference points to, when the edit only changed the version of a `$ref`. */
function refMove(file: string, edit: NodeEdit): string | undefined {
  if (!isVersionMove(edit) || !isString(edit.after)) return undefined;
  const resolved = resolveReference(file, edit.after);
  return resolved.ok ? resolved.file : undefined;
}

function roleOf(kind: FileKindLabel, edit: NodeEdit): NodeRole {
  const { pointer } = edit;
  if (kind === 'openapi' && /^\/(paths|webhooks)(\/|$)/.test(pointer)) return 'root-index';
  if (pointer.startsWith('/x-aspec-versions')) return 'versions';
  if (ROUTE_KEYS.includes(pointer)) return 'route';
  return MARKERS.includes(lastSegment(pointer)) ? 'marker' : 'content';
}

function entry(file: Target, edit: NodeEdit, role: NodeRole): NodeEntry {
  const target = refMove(file.path, edit);
  if (target !== undefined) return { ...edit, file: file.path, kind: file.kind, role: 'ref-move', target };
  return { ...edit, file: file.path, kind: file.kind, role };
}

type Target = { readonly path: string; readonly kind: FileKindLabel };

function modelEntries(target: Target, before: ModelFile, after: ModelFile): NodeEntry[] {
  const content = diffValues(before.content, after.content).map((edit) => entry(target, edit, 'content'));
  const version: NodeEntry[] =
    before.version === after.version
      ? []
      : [
          {
            pointer: '',
            action: 'replace',
            before: before.version,
            after: after.version,
            file: target.path,
            kind: target.kind,
            role: 'version',
          },
        ];
  const history = diffValues(historyJson(before.history), historyJson(after.history)).map((edit) =>
    entry(target, { ...edit, pointer: `/migrations${edit.pointer}` }, 'history'),
  );
  return [...content, ...version, ...history];
}

function valueEntries(target: Target, before: SideFile, after: SideFile): NodeEntry[] {
  const models = { before: before.tree?.model, after: after.tree?.model };
  if (models.before !== undefined && models.after !== undefined)
    return modelEntries(target, models.before, models.after);
  /* v8 ignore next -- callers pass parsed files */
  if (before.value === undefined || after.value === undefined) return [];
  return diffValues(before.value, after.value).map((edit) => entry(target, edit, roleOf(target.kind, edit)));
}

function fileEntries(file: ChangedFile, before: SideFile | undefined): NodeEntry[] {
  const after = file.after;
  if (file.formattingOnly || before?.value === undefined || after?.value === undefined) return [];
  return valueEntries({ path: file.path, kind: file.kind }, before, after);
}

/** The node entries of every modified file and of every renamed model file (compared with its base file). */
export function nodeEntries(files: readonly ChangedFile[], renames: Renames): NodeEntry[] {
  const byPath = new Map(files.map((file) => [file.path, file]));
  return files.flatMap((file) => {
    const from = renames.models.get(file.path);
    const before = from === undefined ? file.before : byPath.get(from)?.before;
    return fileEntries(file, before);
  });
}
