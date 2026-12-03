/**
 * References between tree files (AD §5.5): every reference is relative and file-based; a reference into a model file
 * names the current version as a JSON Pointer fragment (`../../schemas/Order.yaml#/v1.0`, a named entry
 * `../../examples/Error.yaml#/v1.0/BadRequest`). A reference is a URI reference: path segments and the fragment are
 * percent-decoded when resolved and percent-encoded when written, so an encoded file name (`A%20B.yaml`, AD §11.3) is
 * written `A%2520B.yaml`.
 */
import { isRepoPath } from '../store/index.ts';
import { formatPointer, parsePointer } from '../util/index.ts';
import { parseVersion } from './version.ts';

export interface ReferenceParts {
  /** The text before `#` (empty for a same-document reference) */
  readonly path: string;
  /** The raw text after `#`, `undefined` when there is no `#` */
  readonly fragment: string | undefined;
}

/**
 * Why a reference does not resolve to a tree file:
 * - `same-file`: no path (`#/…`), forbidden in the tree;
 * - `remote`: a URI with a scheme (`https:`, `file:`);
 * - `absolute`: a path starting with `/`;
 * - `outside-root`: `..` above the repository root;
 * - `malformed`: an empty segment, bad percent-encoding, or a fragment that is not a JSON Pointer.
 */
export type ReferenceProblem = 'same-file' | 'remote' | 'absolute' | 'outside-root' | 'malformed';

export type ResolvedReference =
  | {
      readonly ok: true;
      /** Repository path of the target file */
      readonly file: string;
      /** The decoded fragment pointer (`''` without fragment) */
      readonly pointer: string;
      /** The version the fragment names (`v1.0`), when its first segment is a version key */
      readonly version?: string;
      /** The pointer after the version segment (`/BadRequest`; `''` for the whole content) */
      readonly rest: string;
    }
  | { readonly ok: false; readonly problem: ReferenceProblem };

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

export function splitReference(ref: string): ReferenceParts {
  const at = ref.indexOf('#');
  return at < 0 ? { path: ref, fragment: undefined } : { path: ref.slice(0, at), fragment: ref.slice(at + 1) };
}

function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}

/** The version and the rest of a fragment pointer (`/v1.0/Exception` → `v1.0`, `/Exception`). */
export function splitVersionPointer(pointer: string): { readonly version?: string; readonly rest: string } {
  const segments = parsePointer(pointer) ?? [];
  const [first, ...rest] = segments;
  if (first === undefined || parseVersion(first) === undefined) return { rest: pointer };
  return { version: first, rest: formatPointer(rest) };
}

type Joined = { readonly file: string } | { readonly problem: 'outside-root' | 'malformed' };

/** One path segment applied to a folder stack; a problem when it is malformed or climbs above the root. */
function applySegment(folder: string[], raw: string): 'outside-root' | 'malformed' | undefined {
  const segment = decode(raw);
  if (segment === undefined || segment === '' || segment.includes('/')) return 'malformed';
  if (segment === '..') return folder.pop() === undefined ? 'outside-root' : undefined;
  if (segment !== '.') folder.push(segment);
  return undefined;
}

function joinPath(from: string, path: string): Joined {
  const folder = from.split('/').slice(0, -1);
  for (const raw of path.split('/')) {
    const problem = applySegment(folder, raw);
    if (problem !== undefined) return { problem };
  }
  const file = folder.join('/');
  return isRepoPath(file) ? { file } : { problem: 'malformed' };
}

function pathProblem(path: string): ReferenceProblem | undefined {
  if (path === '') return 'same-file';
  if (SCHEME.test(path)) return 'remote';
  return path.startsWith('/') ? 'absolute' : undefined;
}

/** Resolves a reference written in the file `from` (a repository path) to the target file and fragment. */
export function resolveReference(from: string, ref: string): ResolvedReference {
  const { path, fragment } = splitReference(ref);
  const problem = pathProblem(path);
  if (problem !== undefined) return { ok: false, problem };
  const joined = joinPath(from, path);
  if ('problem' in joined) return { ok: false, problem: joined.problem };
  const { file } = joined;
  const pointer = fragment === undefined ? '' : decode(fragment);
  if (pointer === undefined || parsePointer(pointer) === undefined) return { ok: false, problem: 'malformed' };
  const { version, rest } = splitVersionPointer(pointer);
  return { ok: true, file, pointer, ...(version === undefined ? {} : { version }), rest };
}

function encodeSegment(segment: string): string {
  return segment === '.' || segment === '..' ? segment : encodeURIComponent(segment);
}

function encodeFragment(pointer: string): string {
  return pointer.split('/').map(encodeURIComponent).join('/');
}

/**
 * The relative reference from file `from` to file `to` (repository paths), with an optional fragment pointer:
 * `./Money.yaml` in the same folder, `../types/OrderId.yaml#/v1.0` elsewhere.
 */
export function relativeReference(from: string, to: string, pointer?: string): string {
  const source = from.split('/').slice(0, -1);
  const target = to.split('/');
  let common = 0;
  while (common < source.length && common < target.length - 1 && source[common] === target[common]) common++;
  const up = source.slice(common).map(() => '..');
  const down = target.slice(common);
  const path = [...(up.length === 0 ? ['.'] : up), ...down].map(encodeSegment).join('/');
  return pointer === undefined ? path : `${path}#${encodeFragment(pointer)}`;
}

/** The version a reference names in its fragment (`#/v1.2…`), or `undefined`. */
export function referenceVersion(ref: string): string | undefined {
  const { fragment } = splitReference(ref);
  const pointer = fragment === undefined ? undefined : decode(fragment);
  return pointer === undefined ? undefined : splitVersionPointer(pointer).version;
}

/** The reference without its version segment: `x.yaml#/v1.2` → `x.yaml`, `x.yaml#/v1.2/A` → `x.yaml#/A`. */
export function stripVersionFragment(ref: string): string {
  const { path, fragment } = splitReference(ref);
  const pointer = fragment === undefined ? undefined : decode(fragment);
  if (pointer === undefined) return ref;
  const { version, rest } = splitVersionPointer(pointer);
  if (version === undefined) return ref;
  return rest === '' ? path : `${path}#${encodeFragment(rest)}`;
}

/** The reference naming `version`: a version segment is replaced or inserted (`x.yaml#/A` → `x.yaml#/v1.0/A`). */
export function setVersionFragment(ref: string, version: string): string {
  const stripped = stripVersionFragment(ref);
  const { path, fragment } = splitReference(stripped);
  const rest = fragment === undefined ? '' : (decode(fragment) ?? fragment);
  return `${path}#${encodeFragment(`/${version}${rest}`)}`;
}
