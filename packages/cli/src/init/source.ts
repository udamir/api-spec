/**
 * Where the input is read from (AD §8.3 step 1): the store root that bounds relative references (the repository when
 * the input lies in it, else the working directory when it lies there, else the input's own folder), the entry path
 * under that root, and the text recorded in the manifest and notes (never a machine path).
 */
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { FsStore } from '../store/index.ts';
import { isRemote, type DocumentSource, type FetchText } from './input/documents.ts';

export interface InputLocation {
  readonly source: DocumentSource;
  readonly entry: string;
  /** The input as recorded (`contracts/orders.yaml`) */
  readonly recorded: string;
}

function inside(root: string, path: string): string | undefined {
  const rel = relative(root, path);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? undefined : rel.split(sep).join('/');
}

/** Locates the input for reading. */
export function locateInput(
  input: string,
  roots: { readonly cwd: string; readonly out: string },
  remote: {
    readonly allowRemote: boolean;
    readonly fetchText: FetchText;
  },
): InputLocation {
  if (isRemote(input)) return { source: { store: new FsStore(roots.cwd), ...remote }, entry: input, recorded: input };
  const { root, entry } = rootOf(resolve(roots.cwd, input), roots);
  return { source: { store: new FsStore(root), ...remote }, entry, recorded: entry };
}

function rootOf(
  absolute: string,
  roots: { readonly cwd: string; readonly out: string },
): { root: string; entry: string } {
  const inOut = inside(roots.out, absolute);
  if (inOut !== undefined) return { root: roots.out, entry: inOut };
  const inCwd = inside(roots.cwd, absolute);
  if (inCwd !== undefined) return { root: roots.cwd, entry: inCwd };
  return { root: dirname(absolute), entry: basename(absolute) };
}
