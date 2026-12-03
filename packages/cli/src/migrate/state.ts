/**
 * The in-memory tree the apply engine works on (MCD §3 principle 2): every tree file as its content (the current
 * version's content for a model file, the value otherwise) with the model's version and history, or as verbatim bytes
 * for a file that did not parse or has no known kind. Values are never mutated; every step builds a new state.
 */
import {
  INVENTORY_FILE,
  classifyFile,
  rootKindOf,
  treeFolderOf,
  type FileKind,
  type Layout,
  type Tree,
  type TreeFolder,
} from '../layout/index.ts';
import { writeCanonical } from '../normalize/index.ts';
import { ROOT_CONTEXTS, childContext, type Context } from '../oas/index.ts';
import { BASE_VERSION, wrapModel, type History } from '../revision/index.ts';
import { childPointer, isJsonArray, isJsonObject, objectFromEntries, parsePointer, type Json } from '../util/index.ts';

export interface ModelInfo {
  readonly version: string;
  readonly history: History;
}

export interface StateFile {
  readonly kind: FileKind;
  /** The content changes address: the current version's content of a model file, the whole value otherwise */
  readonly content: Json;
  readonly model?: ModelInfo;
  /** Verbatim bytes of a file that did not parse or has no known kind; such a file is never edited */
  readonly raw?: Uint8Array;
}

/** Tree files by repository path. */
export type TreeState = ReadonlyMap<string, StateFile>;

const MODEL_FOLDERS: ReadonlySet<TreeFolder> = new Set(['schemas', 'types', 'examples']);
const MODEL_KINDS: ReadonlySet<FileKind> = new Set(['schema-model', 'example-model']);
const ENCODER = new TextEncoder();

/** The state of a loaded tree. */
export function stateOfTree(tree: Tree): Map<string, StateFile> {
  const state = new Map<string, StateFile>();
  for (const file of tree.files.values()) {
    if (!file.parsed || file.kind === 'unknown') {
      state.set(file.path, { kind: file.kind, content: null, raw: file.bytes });
      continue;
    }
    const model = file.model === undefined ? undefined : { version: file.model.version, history: file.model.history };
    state.set(file.path, { kind: file.kind, content: file.content, ...(model === undefined ? {} : { model }) });
  }
  return state;
}

/** The kind of a file created with `content` at `path`; `undefined` outside the tree folders. */
export function newFile(path: string, content: Json, layout: Layout): StateFile | undefined {
  const folder = treeFolderOf(path, layout);
  if (folder === undefined) return undefined;
  const { kind } = classifyFile({ path, folder, value: content });
  if (kind === 'unknown') return undefined;
  const model = MODEL_FOLDERS.has(folder) && MODEL_KINDS.has(kind) ? { version: BASE_VERSION, history: [] } : undefined;
  return { kind, content, ...(model === undefined ? {} : { model }) };
}

/** The context of a file's content (the version's content context for a model file). */
export function contentContext(file: Pick<StateFile, 'kind' | 'model' | 'content'>): Context {
  const root = ROOT_CONTEXTS[rootKindOf(file.kind)];
  return file.model === undefined ? root : childContext(root, file.model.version, file.content);
}

/** The written value of a file: the model wrapper, or the content. */
export function fileValue(file: StateFile): Json {
  if (file.model === undefined) return file.content;
  return wrapModel({ version: file.model.version, content: file.content, history: file.model.history });
}

/** The canonical bytes of a file (the verbatim bytes of a raw file). */
export function fileBytes(file: StateFile): Uint8Array {
  return file.raw ?? ENCODER.encode(writeCanonical(fileValue(file), rootKindOf(file.kind)));
}

/** Whether a path is a tree file or the inventory: what the expected tree holds. */
export function isExpectedPath(path: string, layout: Layout): boolean {
  return path === INVENTORY_FILE || treeFolderOf(path, layout) !== undefined;
}

/** The value with the node at a concrete pointer replaced (copies only along the path). */
export function setAtPointer(root: Json, pointer: string, value: Json): Json {
  const segments = parsePointer(pointer) ?? [];
  const write = (node: Json, index: number): Json => {
    const segment = segments[index];
    if (segment === undefined) return value;
    if (isJsonArray(node)) return node.map((item, at) => (String(at) === segment ? write(item, index + 1) : item));
    /* v8 ignore next -- pointers come from walking this value, so a member segment always meets an object */
    if (!isJsonObject(node)) return node;
    return objectFromEntries(
      Object.entries(node).map(([key, item]): readonly [string, Json] => [
        key,
        key === segment ? write(item, index + 1) : item,
      ]),
    );
  };
  return write(root, 0);
}

/** The file pointer of a content pointer. */
export function filePointerOf(file: Pick<StateFile, 'model'>, pointer: string): string {
  return file.model === undefined ? pointer : `${childPointer('', file.model.version)}${pointer}`;
}
