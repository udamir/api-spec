// The documents to lint, as Spectral CLI lists them (`listFiles`): existing files as given, every other argument as a
// glob; with `--fail-on-unmatched-globs` each pattern is matched alone and the patterns without a file are reported.
// URLs are kept (and refused later). Targets sort with the pinned `en` collator (Spectral: `localeCompare`, D-04).

import { stat } from 'node:fs/promises';
import { normalize, resolve } from 'node:path';
import { textCollator } from '@api-spec/lint/internal';
import { globFiles } from './glob.ts';

export interface Targets {
  readonly files: readonly string[];
  readonly unmatched: readonly string[];
}

const isUrl = (pattern: string): boolean => /^https?:\/\//.test(pattern);

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

/** The files of some patterns: literal files first, then glob matches, without duplicates. */
const match = async (patterns: readonly string[], cwd: string): Promise<string[]> => {
  const found: string[] = [];
  for (const pattern of patterns) {
    const literal = resolve(cwd, pattern);
    found.push(...((await isFile(literal)) ? [normalize(literal)] : await globFiles(pattern, cwd)));
  }
  return [...new Set(found)];
};

/** Lists the targets of the document arguments. */
export const listTargets = async (
  patterns: readonly string[],
  failOnUnmatched: boolean,
  cwd: string,
): Promise<Targets> => {
  const urls = patterns.filter(isUrl);
  const files = patterns.filter((pattern) => !isUrl(pattern)).map((pattern) => pattern.replace(/\\/g, '/'));
  const unmatched: string[] = [];
  const found: string[] = [];
  for (const pattern of failOnUnmatched ? files : []) {
    const matched = await match([pattern], cwd);
    if (matched.length === 0) unmatched.push(pattern);
    found.push(...matched);
  }
  if (!failOnUnmatched) found.push(...(await match(files, cwd)));
  return { files: [...new Set([...urls, ...found])].sort(textCollator.compare), unmatched };
};
