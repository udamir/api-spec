// Glob patterns as Spectral CLI matches them (fast-glob with `dot: true`, `absolute: true`, files only): `*`, `?`,
// `**` segments, `[...]` classes, `{a,b}` alternatives; a pattern is walked from its static leading directories.

import type { Dirent, Stats } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

const SPECIAL = /[*?[\]{}]/;

/** True when the pattern has glob syntax. */
export const isGlob = (pattern: string): boolean => SPECIAL.test(pattern);

/** The index of the `}` closing the `{` at `open`, or -1. */
const closingBrace = (pattern: string, open: number): number => {
  let depth = 0;
  for (let i = open; i < pattern.length; i++) {
    const char = pattern.charAt(i);
    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i;
  }
  return -1;
};

/** The alternatives of a brace body, split at top-level commas. */
const alternatives = (body: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const char = body.charAt(i);
    if (char === '{') depth++;
    else if (char === '}') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  return [...parts, body.slice(start)];
};

const escapeRegex = (char: string): string => char.replace(/[.+^$()|\\/]/g, '\\$&');

interface Token {
  readonly source: string;
  readonly length: number;
}

const braceToken = (pattern: string, at: number): Token => {
  const close = closingBrace(pattern, at);
  if (close === -1) return { source: '\\{', length: 1 };
  const options = alternatives(pattern.slice(at + 1, close)).map(segmentSource);
  return { source: `(?:${options.join('|')})`, length: close - at + 1 };
};

const classToken = (pattern: string, at: number): Token => {
  const close = pattern.indexOf(']', at + 2);
  if (close === -1) return { source: '\\[', length: 1 };
  const body = pattern
    .slice(at + 1, close)
    .replace(/^!/, '^')
    .replace(/\\/g, '\\\\');
  return { source: `[${body}]`, length: close - at + 1 };
};

const TOKENS: Readonly<Record<string, (pattern: string, at: number) => Token>> = {
  '*': () => ({ source: '[^/]*', length: 1 }),
  '?': () => ({ source: '[^/]', length: 1 }),
  '{': braceToken,
  '[': classToken,
};

/** The regular expression source of a pattern without `**` segments. */
function segmentSource(pattern: string): string {
  let out = '';
  for (let i = 0; i < pattern.length;) {
    const char = pattern.charAt(i);
    const make = TOKENS[char];
    const token = make === undefined ? undefined : make(pattern, i);
    out += token?.source ?? escapeRegex(char);
    i += token?.length ?? 1;
  }
  return out;
}

/** The expression matching paths relative to the base for the glob part of a pattern. */
export const globRegex = (pattern: string): RegExp => {
  const segments = pattern.split('/');
  const source = segments
    .map((segment, i) => {
      const last = i === segments.length - 1;
      if (segment === '**') return last ? '.*' : '(?:[^/]*/)*';
      return `${segmentSource(segment)}${last ? '' : '/'}`;
    })
    .join('');
  return new RegExp(`^${source}$`);
};

/** Splits a pattern into its static leading directories and the rest. */
export const splitPattern = (pattern: string): { base: string; rest: string } => {
  const segments = pattern.split('/');
  const first = segments.findIndex((segment) => isGlob(segment));
  const cut = first === -1 ? segments.length - 1 : first;
  return { base: segments.slice(0, cut).join('/'), rest: segments.slice(cut).join('/') };
};

/** A directory of the walk: its path, its real path (for cycles through links), its path relative to the root. */
interface Place {
  readonly path: string;
  readonly real: string;
  readonly prefix: string;
}

/** The real path of a linked directory, undefined when the link leads back to an ancestor (a cycle). */
const linkedDirectory = async (path: string, from: Place): Promise<string | undefined> => {
  const target = await realpath(path);
  return `${from.real}/`.startsWith(`${target}/`) ? undefined : target;
};

const entryKind = (path: string, entry: Dirent): Promise<Stats | Dirent | undefined> | Dirent =>
  entry.isSymbolicLink() ? stat(path).catch(() => undefined) : entry;

/** Collects the files under a directory (relative to the walk's root), `depth` levels deep at most. */
const walk = async (place: Place, depth: number, found: string[]): Promise<void> => {
  if (depth === 0) return;
  let entries: Dirent[];
  try {
    entries = await readdir(place.path, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(place.path, entry.name);
    const relative = `${place.prefix}${entry.name}`;
    const kind = await entryKind(path, entry);
    if (kind?.isFile() === true) found.push(relative);
    if (kind?.isDirectory() !== true) continue;
    const real = entry.isSymbolicLink() ? await linkedDirectory(path, place) : join(place.real, entry.name);
    if (real !== undefined) await walk({ path, real, prefix: `${relative}/` }, depth - 1, found);
  }
};

/** The files a glob pattern matches, absolute, in walk order. */
export const globFiles = async (pattern: string, cwd: string): Promise<string[]> => {
  const normalized = pattern.replace(/\\/g, '/');
  const { base, rest } = splitPattern(normalized);
  const root = isAbsolute(normalized) && base === '' ? '/' : resolve(cwd, base);
  const regex = globRegex(rest);
  const files: string[] = [];
  const segments = rest.split('/');
  const real = await realpath(root).catch(() => root);
  await walk({ path: root, real, prefix: '' }, segments.includes('**') ? Infinity : segments.length, files);
  return files.filter((file) => regex.test(file)).map((file) => join(root, file));
};
