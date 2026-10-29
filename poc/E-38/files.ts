/** Test helpers for track M experiments: edit tree file maps (`Record<repoPath, text>`) by value. */
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { classifyFor } from '../../src/layout/tree.ts';
import { loadManifest } from '../../src/layout/manifest.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';

export type Files = Record<string, string>;

function kindOf(files: Files, path: string) {
  const m = loadManifest(files['aspec.yaml']!).manifest!;
  const root = m.layout.root;
  const rel = root ? path.slice(root.length + 1) : path;
  return classifyFor(rel, m.layout).kind;
}

export function readValue(files: Files, path: string): unknown {
  const t = files[path];
  if (t === undefined) throw new Error(`no file ${path}`);
  return toValue(parseYaml(t));
}

/** Write a value as canonical text of the file's kind. */
export function put(files: Files, path: string, value: unknown): Files {
  return { ...files, [path]: serializeValue(value, rootContextForKind(kindOf(files, path)), {}) };
}

/** Edit a file's value in place (the callback mutates or returns a new value). */
export function edit(files: Files, path: string, fn: (v: any) => unknown): Files {
  const v = readValue(files, path);
  const r = fn(v);
  return put(files, path, r === undefined ? v : r);
}

export function remove(files: Files, path: string): Files {
  const out = { ...files };
  delete out[path];
  return out;
}

export async function treeOf(files: Files): Promise<Tree> {
  return loadTree(new MemoryStore(files));
}
