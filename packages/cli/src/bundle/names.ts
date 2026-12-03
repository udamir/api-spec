/**
 * Component names of the bundle (AD §5.3, §5.6, §14.2 steps 3 and 5): the assemble table extended with view names. A
 * view is a projection in its own file in `schemas/`: a schema whose content is a `$ref` to another schema file (with
 * the sibling keywords that narrow it). It gets `<Base><View>` (`schemas/CoreSymbol/read.yaml` → `CoreSymbolRead`);
 * a file whose own name already starts with the base name keeps it. Names stay unique (a numbered suffix otherwise).
 */
import { componentTable, type ComponentTable } from '../assemble/index.ts';
import { pascalCase, type Tree, type TreeFile } from '../layout/index.ts';
import { resolveReference } from '../revision/index.ts';
import { getProp, isJsonObject, isString } from '../util/index.ts';

function projectedRef(file: TreeFile): string | undefined {
  if (file.folder !== 'schemas' || file.kind !== 'schema-model' || !isJsonObject(file.content)) return undefined;
  const ref = getProp(file.content, '$ref');
  return isString(ref) ? ref : undefined;
}

/** The base file a view projects, or `undefined` when the file is not a view. */
export function viewBase(tree: Tree, file: TreeFile): TreeFile | undefined {
  const ref = projectedRef(file);
  const resolved = ref === undefined ? undefined : resolveReference(file.path, ref);
  const base = resolved?.ok === true && resolved.rest === '' ? tree.files.get(resolved.file) : undefined;
  return base?.kind === 'schema-model' && base.path !== file.path ? base : undefined;
}

function viewName(base: string, view: string): string {
  const own = pascalCase(view);
  return own.startsWith(base) ? own : `${base}${own}`;
}

function unique(name: string, taken: ReadonlySet<string>): string {
  let candidate = name;
  for (let n = 2; taken.has(candidate); n++) candidate = `${name}${n}`;
  return candidate;
}

function viewRenames(tree: Tree, table: ComponentTable): Map<string, string> {
  const renames = new Map<string, string>();
  for (const file of tree.files.values()) {
    const base = table.byFile.has(file.path) ? viewBase(tree, file) : undefined;
    const baseName = base === undefined ? undefined : table.byFile.get(base.path);
    if (file.name !== undefined && baseName !== undefined) renames.set(file.path, viewName(baseName, file.name));
  }
  return renames;
}

/** The component table of a bundle: file names, views as `<Base><View>`. */
export function bundleComponents(tree: Tree): ComponentTable {
  const table = componentTable(tree);
  const renames = viewRenames(tree, table);
  const taken = new Set([...table.byFile].filter(([path]) => !renames.has(path)).map(([, name]) => name));
  const byFile = new Map<string, string>();
  for (const [path, name] of table.byFile) {
    const renamed = renames.get(path);
    const final = renamed === undefined ? name : unique(renamed, taken);
    taken.add(final);
    byFile.set(path, final);
  }
  return { byFile, byName: new Map([...byFile].map(([path, name]) => [name, path])), collisions: table.collisions };
}
