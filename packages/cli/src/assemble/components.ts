/**
 * The component name table (AD §14.2 steps 3–4): which `components/schemas` name stands for which model file, so a
 * reference into a model file becomes `#/components/schemas/<Name>`. Names come from file names in `schemas/` and
 * `types/`; the bundle extends the table (views as `<Base><View>`, hoisted marked inline schemas). Two files with the
 * same name (TR-013) keep the name in path order; the later ones get a numbered name and are listed as collisions.
 */
import type { Tree } from '../layout/index.ts';
import { escapeSegment } from '../util/index.ts';

export interface ComponentTable {
  /** Component name by model file path */
  readonly byFile: ReadonlyMap<string, string>;
  /** Model file path by component name */
  readonly byName: ReadonlyMap<string, string>;
  /** Names shared by several files: the name and every file that has it, in path order */
  readonly collisions: readonly { readonly name: string; readonly files: readonly string[] }[];
}

function uniqueName(name: string, taken: ReadonlyMap<string, string>): string {
  let candidate = name;
  for (let n = 2; taken.has(candidate); n++) candidate = `${name}${n}`;
  return candidate;
}

/** The schema components of a tree: every schema model file of `schemas/` and `types/`. */
export function componentTable(tree: Tree): ComponentTable {
  const byFile = new Map<string, string>();
  const byName = new Map<string, string>();
  const shared = new Map<string, string[]>();
  for (const file of tree.files.values()) {
    if (
      file.kind !== 'schema-model' ||
      (file.folder !== 'schemas' && file.folder !== 'types') ||
      file.name === undefined
    )
      continue;
    const name = uniqueName(file.name, byName);
    byFile.set(file.path, name);
    byName.set(name, file.path);
    shared.set(file.name, [...(shared.get(file.name) ?? []), file.path]);
  }
  const collisions = [...shared].filter(([, files]) => files.length > 1).map(([name, files]) => ({ name, files }));
  return { byFile, byName, collisions };
}

/** The internal reference to a schema component, with an optional pointer below it (URI-encoded fragment). */
export function componentRef(name: string, rest = ''): string {
  const pointer = `/components/schemas/${escapeSegment(name)}${rest}`;
  return `#${pointer.split('/').map(encodeURIComponent).join('/')}`;
}
