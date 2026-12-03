/**
 * Model files (AD §5.1): exactly two root keys, the current version with the content under it and `migrations` with
 * the history. The unwrap layer (AD §16.2) reads the current content; `wrapModel` writes the two keys back.
 */
import { childPointer, getProp, isJsonObject, type Json, type JsonObject } from '../util/index.ts';
import type { StructureProblem } from './changes.ts';
import { HISTORY_KEY, historyJson, latestVersion, parseHistory, type History } from './history.ts';
import { parseVersion } from './version.ts';

export interface ModelFile {
  /** The current version key (`v2.1`) */
  readonly version: string;
  /** The content under the version key: a Schema Object, or a map of Example Objects or example records */
  readonly content: Json;
  readonly history: History;
}

/**
 * Why a value is not a model file:
 * - `not-object`: the root is not a map;
 * - `no-version`: no version key;
 * - `several-versions`: more than one version key (earlier versions are never kept, AD §5.1);
 * - `extra-keys`: a root key other than the version key and `migrations`;
 * - `no-history`: no `migrations` section.
 */
export type ModelShapeProblem = 'not-object' | 'no-version' | 'several-versions' | 'extra-keys' | 'no-history';

export type Unwrapped =
  | {
      readonly ok: true;
      readonly model: ModelFile;
      /** History problems and a current version that is not the last history key (`history-sequence`) */
      readonly problems: readonly StructureProblem[];
    }
  | { readonly ok: false; readonly problem: ModelShapeProblem };

interface ModelParts {
  readonly version: string;
  readonly content: Json;
  readonly history: Json;
}

function modelParts(value: JsonObject): ModelParts | ModelShapeProblem {
  const [first, second] = Object.entries(value).filter(([key]) => parseVersion(key) !== undefined);
  if (first === undefined) return 'no-version';
  if (second !== undefined) return 'several-versions';
  const history = getProp(value, HISTORY_KEY);
  if (history === undefined) return 'no-history';
  if (Object.keys(value).length > 2) return 'extra-keys';
  return { version: first[0], content: first[1], history };
}

/** Whether a value has the shape of a model file (one version key; used to classify files by content). */
export function isModelShape(value: Json): boolean {
  return isJsonObject(value) && Object.keys(value).filter((key) => parseVersion(key) !== undefined).length === 1;
}

/** The current version, content and history of a model file value. */
export function unwrapModel(value: Json): Unwrapped {
  if (!isJsonObject(value)) return { ok: false, problem: 'not-object' };
  const parts = modelParts(value);
  if (typeof parts === 'string') return { ok: false, problem: parts };
  const { version, content } = parts;
  const parsed = parseHistory(parts.history, `/${HISTORY_KEY}`);
  const problems: StructureProblem[] = [...parsed.problems];
  if (latestVersion(parsed.history) !== version)
    problems.push({ pointer: childPointer('', version), code: 'history-sequence' });
  return { ok: true, model: { version, content, history: parsed.history }, problems };
}

/** The written value of a model file: the version key with its content, then the history. */
export function wrapModel(model: ModelFile): JsonObject {
  return { [model.version]: model.content, [HISTORY_KEY]: historyJson(model.history) };
}

/** The content pointer of a model file pointer: `/v1.0/properties/x` → `/properties/x`; other pointers unchanged. */
export function contentPointer(model: Pick<ModelFile, 'version'>, pointer: string): string | undefined {
  const prefix = childPointer('', model.version);
  if (pointer === prefix) return '';
  return pointer.startsWith(`${prefix}/`) ? pointer.slice(prefix.length) : undefined;
}

/** The file pointer of a content pointer of a model file. */
export function filePointer(model: Pick<ModelFile, 'version'>, pointer: string): string {
  return `${childPointer('', model.version)}${pointer}`;
}
