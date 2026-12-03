/**
 * Version arithmetic (AD §7): `v<version>.<revision>`. A breaking change of a file moves the version (`v<n+1>.0`),
 * any other change the revision (`v<n>.<r+1>`). Which number moves is decided by the classifier (a later module);
 * this file only knows the numbers.
 */
import { parseVersionKey } from '../oas/index.ts';

export interface Version {
  readonly major: number;
  readonly minor: number;
}

/** The first version of every file (`init` and `new: true`). */
export const BASE_VERSION = 'v1.0';

/** A version key's numbers, or `undefined` when the text is not `v<n>.<m>` (no leading zeros). */
export function parseVersion(text: string): Version | undefined {
  const parsed = parseVersionKey(text);
  return parsed === undefined ? undefined : { major: parsed[0], minor: parsed[1] };
}

export function formatVersion(version: Version): string {
  return `v${version.major}.${version.minor}`;
}

/** Orders versions by major, then minor. */
export function compareVersions(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor;
}

/** The next revision: `v2.1` → `v2.2`. */
export function nextRevision(version: Version): Version {
  return { major: version.major, minor: version.minor + 1 };
}

/** The next major version: `v2.1` → `v3.0`. */
export function nextMajor(version: Version): Version {
  return { major: version.major + 1, minor: 0 };
}

/** Whether `next` may follow `previous` in a history: the next revision or the next major version (AD §5.1). */
export function isSuccessor(previous: Version, next: Version): boolean {
  const revision = nextRevision(previous);
  const major = nextMajor(previous);
  return compareVersions(next, revision) === 0 || compareVersions(next, major) === 0;
}
