/**
 * What a developer does by hand in a clone: edit a file in place (a text replacement that must match exactly once),
 * write a new file, read one back, and read the parts of a JSON report the scenario asserts on.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isJsonArray, isJsonObject, isString, type Json, type JsonObject } from '../../../src/util/index.ts';
import type { GitRepo } from './git.ts';
import type { AspecRun } from './workspace.ts';

/** `text` with `from` replaced by `to`; `from` must occur exactly once. */
export function replaceOnce(text: string, from: string, to: string): string {
  const first = text.indexOf(from);
  if (first < 0 || text.indexOf(from, first + 1) >= 0)
    throw new Error(`expected exactly one occurrence of:\n${from}\nin:\n${text}`);
  return `${text.slice(0, first)}${to}${text.slice(first + from.length)}`;
}

export function readText(repo: GitRepo, path: string): Promise<string> {
  return readFile(join(repo.dir, path), 'utf8');
}

export async function writeText(repo: GitRepo, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(repo.dir, path)), { recursive: true });
  await writeFile(join(repo.dir, path), text);
}

/** Edits a file of the clone in place. */
export async function editFile(repo: GitRepo, path: string, edit: (text: string) => string): Promise<void> {
  await writeText(repo, path, edit(await readText(repo, path)));
}

export async function removePath(repo: GitRepo, path: string): Promise<void> {
  await rm(join(repo.dir, path), { recursive: true, force: true });
}

/** `report.data` of a run (an empty object when the run wrote no JSON report or no data). */
export function dataOf(run: AspecRun): JsonObject {
  const data = run.report?.data;
  return data !== undefined && isJsonObject(data) ? data : {};
}

/** A member of `report.data`. */
export function field(run: AspecRun, key: string): Json | undefined {
  return dataOf(run)[key];
}

/** The objects of a list member of `report.data`. */
export function records(run: AspecRun, key: string): JsonObject[] {
  const value = dataOf(run)[key];
  return isJsonArray(value) ? value.filter(isJsonObject) : [];
}

/** The string members `key` of a list of records. */
export function strings(items: readonly JsonObject[], key: string): string[] {
  return items.flatMap((item) => {
    const value = item[key];
    return isString(value) ? [value] : [];
  });
}

/** `<rule> <template>` per finding of a run, in report order. */
export function rules(run: AspecRun): string[] {
  return (run.report?.findings ?? []).map((finding) => `${finding.rule} ${finding.message.template}`);
}
