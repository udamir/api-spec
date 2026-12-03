/**
 * Endpoint versions (AD §5.4): `x-aspec-versions` maps every version of an endpoint to the tag that produced it,
 * `BASELINE` for `init`. A new endpoint starts at `v1.0: <tag>`; every migration with a group for the endpoint or a
 * cascade update in it adds the next revision. Endpoints never take a major version (AD §7.1, RV-006).
 */
import { childPointer, isJsonObject, isString, type Json, type JsonObject } from '../util/index.ts';
import { sortProblems, type StructureProblem } from './changes.ts';
import { BASE_VERSION, compareVersions, formatVersion, nextRevision, parseVersion, type Version } from './version.ts';

/** The endpoint marker that holds the version map. */
export const VERSIONS_KEY = 'x-aspec-versions';

export interface EndpointVersion {
  readonly version: string;
  readonly tag: string;
}

/** Endpoint versions in version order. */
export type EndpointVersions = readonly EndpointVersion[];

interface Parsed extends EndpointVersion {
  readonly parsed: Version;
}

function sequenceProblems(entries: readonly Parsed[], pointer: string): StructureProblem[] {
  const expected = [BASE_VERSION, ...entries.slice(0, -1).map((entry) => formatVersion(nextRevision(entry.parsed)))];
  return entries.flatMap((entry, index): StructureProblem[] => {
    if (entry.version === expected[index]) return [];
    return [
      { pointer: childPointer(pointer, entry.version), code: index === 0 ? 'first-version' : 'history-sequence' },
    ];
  });
}

function entryOf(key: string, tag: Json, pointer: string): Parsed | StructureProblem {
  const parsed = parseVersion(key);
  if (parsed === undefined) return { pointer: childPointer(pointer, key), code: 'bad-version-key' };
  if (!isString(tag) || tag === '') return { pointer: childPointer(pointer, key), code: 'bad-type' };
  return { version: key, tag, parsed };
}

/**
 * The version map of an endpoint (the `x-aspec-versions` value): entries in version order and every problem: a key that
 * is not a version, a tag that is not a non-empty string, a first version other than `v1.0`, a gap or a major move.
 */
export function parseEndpointVersions(
  value: Json | undefined,
  pointer = childPointer('', VERSIONS_KEY),
): { readonly versions: EndpointVersions; readonly problems: readonly StructureProblem[] } {
  if (value === undefined) return { versions: [], problems: [{ pointer, code: 'missing-field' }] };
  if (!isJsonObject(value)) return { versions: [], problems: [{ pointer, code: 'not-object' }] };
  const results = Object.entries(value).map(([key, tag]) => entryOf(key, tag, pointer));
  const entries = results.filter((result): result is Parsed => 'parsed' in result);
  entries.sort((a, b) => compareVersions(a.parsed, b.parsed));
  const problems = [...results.filter((result) => 'code' in result), ...sequenceProblems(entries, pointer)];
  return { versions: entries.map(({ version, tag }) => ({ version, tag })), problems: sortProblems(problems) };
}

/** The current (last) version of an endpoint, or `undefined` when it has none. */
export function currentEndpointVersion(versions: EndpointVersions): string | undefined {
  return versions.at(-1)?.version;
}

/** The versions with one more entry: the next revision for `tag` (`v1.0` for a new endpoint). */
export function appendEndpointVersion(versions: EndpointVersions, tag: string): EndpointVersions {
  const current = currentEndpointVersion(versions);
  const parsed = current === undefined ? undefined : parseVersion(current);
  const version = parsed === undefined ? BASE_VERSION : formatVersion(nextRevision(parsed));
  return [...versions, { version, tag }];
}

/** The JSON form of the version map. */
export function endpointVersionsJson(versions: EndpointVersions): JsonObject {
  const out: Record<string, Json> = {};
  for (const { version, tag } of versions) out[version] = tag;
  return out;
}
