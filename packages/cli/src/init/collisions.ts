/**
 * Planned paths that collide after ASCII case folding (AD §11.3 TR-004): on a case-insensitive file system (macOS,
 * Windows) they are one file or folder, so one would silently overwrite the other. Component names are renamed before
 * this (`plan/names.ts`); what remains comes from routes that differ only in case (`/Users/list`, `/users/all`), which
 * name endpoint folders and cannot be renamed. Init refuses them (IT-003) before anything is written.
 */
import type { Finding } from '../report/index.ts';
import { asciiFold } from '../store/index.ts';
import { sortCodePoint } from '../util/index.ts';
import { initFinding } from './findings.ts';

/** Every file path and every folder path above it. */
function allPaths(files: Iterable<string>): readonly string[] {
  const out = new Set<string>();
  for (const path of files) {
    const segments = path.split('/');
    for (let length = 1; length <= segments.length; length++) out.add(segments.slice(0, length).join('/'));
  }
  return sortCodePoint(out);
}

/** IT-003 `case-collision` for each path whose folded spelling an earlier path already has. */
export function caseCollisionFindings(files: Iterable<string>): readonly Finding[] {
  const first = new Map<string, string>();
  const findings: Finding[] = [];
  for (const path of allPaths(files)) {
    const seen = first.get(asciiFold(path));
    if (seen === undefined) first.set(asciiFold(path), path);
    else findings.push(initFinding('IT-003', { template: 'case-collision', file: path, actual: [seen, path] }));
  }
  return findings;
}
