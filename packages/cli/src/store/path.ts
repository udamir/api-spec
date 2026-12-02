/** Canonical repository paths: relative, `/`-separated, no empty, `.` or `..` segments, no backslash or NUL. */
import { AspecError } from '../util/index.ts';

function invalidPath(path: string): AspecError {
  return new AspecError('config', { rule: 'RT-004', template: 'invalid-path', actual: path });
}

/** Whether a path is a canonical repository-relative file path. */
export function isRepoPath(path: string): boolean {
  if (path === '' || /[\\\0]/.test(path)) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** Returns the path, or throws RT-004 `invalid-path` (exit 2). */
export function checkRepoPath(path: string): string {
  if (!isRepoPath(path)) throw invalidPath(path);
  return path;
}

/** A folder prefix (`''` or a canonical path, a trailing `/` tolerated) as a `startsWith` test. */
export function underPrefix(prefix = ''): (path: string) => boolean {
  const folder = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  if (folder === '') return () => true;
  const start = `${checkRepoPath(folder)}/`;
  return (path) => path.startsWith(start);
}

/** Parent folder of a path (`''` at the root). */
export function parentOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}
