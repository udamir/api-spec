/**
 * `apicli template diff` (DD §6.16): for every node marked `x-apispectree-template`, substitute the placeholders in
 * the current template part and compare canonical JSON; print a unified diff of canonical YAML per differing node.
 */
import { canonicalJson, codePointCompare, getAt, isPlainObject, parsePointer, pointerOf } from '../util/canon.ts';
import { rootContextForKind, walkWithContext } from '../oas/context.ts';
import { parseYaml, toValue } from '../yaml/parse.ts';
import { serializeValue } from '../yaml/serialize.ts';
import type { Tree } from '../layout/tree.ts';
import { MARKER, substitute, templateFiles } from './new.ts';

export interface TemplateDiffEntry {
  operationId: string;
  file: string;
  pointer: string;
  part: string;
  state: 'differs' | 'template-missing';
  diff?: string;
}

function strip(v: unknown): unknown {
  if (!isPlainObject(v)) return v;
  const { [MARKER]: _m, ...rest } = v;
  return rest;
}

export function templateDiff(tree: Tree, operations?: string[]): TemplateDiffEntry[] {
  const out: TemplateDiffEntry[] = [];
  const files = [...tree.files.values()].filter((f) => f.operationId && f.value !== undefined && (!operations?.length || operations.includes(f.operationId))).sort((a, b) => codePointCompare(a.path, b.path));
  for (const f of files) {
    const ctx = rootContextForKind(f.kind);
    walkWithContext(f.value, ctx, (node, c, path) => {
      if (!isPlainObject(node) || typeof node[MARKER] !== 'string') return;
      const marker = node[MARKER] as string;
      const slash = marker.indexOf('/');
      const tpl = marker.slice(0, slash);
      const [rel, frag] = marker.slice(slash + 1).split('#') as [string, string | undefined];
      const parts = templateFiles(tree, tpl);
      const text = parts?.get(rel);
      const pointer = pointerOf(path);
      if (text === undefined) { out.push({ operationId: f.operationId!, file: f.path, pointer, part: marker, state: 'template-missing' }); return; }
      const p = parseYaml(text);
      const tv = substitute(p.ok ? toValue(p) : undefined, f.operationId!);
      const tnode = frag ? getAt(tv, parsePointer(frag)) : tv;
      const a = strip(tnode);
      const b = strip(node);
      if (canonicalJson(a) === canonicalJson(b)) return;
      const ya = serializeValue(a, c).split('\n');
      const yb = serializeValue(b, c).split('\n');
      out.push({ operationId: f.operationId!, file: f.path, pointer, part: marker, state: 'differs', diff: unifiedDiff(ya, yb, `template ${marker}`, `${f.path}#${pointer}`) });
    });
  }
  return out;
}

/** Minimal unified diff (single hunk with full context) from an LCS of lines. */
export function unifiedDiff(a: string[], b: string[], from: string, to: string): string {
  const n = a.length; const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const lines: string[] = [`--- ${from}`, `+++ ${to}`, `@@ -1,${n} +1,${m} @@`];
  let i = 0; let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { lines.push(` ${a[i]}`); i++; j++; }
    else if (i < n && (j >= m || dp[i + 1]![j]! >= dp[i]![j + 1]!)) { lines.push(`-${a[i]}`); i++; }
    else { lines.push(`+${b[j]}`); j++; }
  }
  return lines.join('\n') + '\n';
}
