import { isPlainObject, parsePointer } from '../../util/canon.ts';
import { childContext, elementContext, elementId, joinElement, joinKey, rootContextForKind } from '../../oas/context.ts';
import { rangeOfPointer } from '../../assemble/assemble.ts';
import { makeFinding, type Finding, type FindingInput } from '../../report/types.ts';
import type { Tree } from '../../layout/tree.ts';
import type { RepoPath } from '../../store/store.ts';
import { messageText } from '../messages.ts';

/** Identity path of a pointer inside a file (DD §6.2.3): map keys and array identities, not indexes (except opaque payloads). */
export function identityPathOf(tree: Tree, file: RepoPath | undefined, pointer: string | undefined): string {
  if (!file || !pointer) return pointer ?? '';
  const f = tree.file(file);
  if (!f || f.value === undefined) return pointer;
  let segs: string[];
  try { segs = parsePointer(pointer); } catch { return pointer; }
  let ctx = rootContextForKind(f.kind);
  let cur: unknown = f.value;
  let out = '';
  for (const s of segs) {
    if (Array.isArray(cur)) {
      const i = Number(s);
      const el = cur[i];
      const id = ctx.startsWith('list<') || ['Enum', 'Set', 'OpTags', 'XExamples'].includes(ctx) ? elementId(ctx, el, i) : `i:${i}`;
      out = joinElement(out, id);
      ctx = elementContext(ctx, i, el);
      cur = el;
    } else {
      const v = isPlainObject(cur) ? cur[s] : undefined;
      out = joinKey(out, s);
      ctx = childContext(ctx, s, v);
      cur = v;
    }
  }
  return out;
}

export interface MkInput extends Omit<FindingInput, 'text'> {
  /** values for the CLI message template (never API content) */
  vars?: Record<string, string | number>;
  text?: string;
  patchFile?: RepoPath;
  preconditions?: string[];
  nativeCode?: string;
}

/** Build a finding with range, identity path and a templated CLI message. */
export function mk(tree: Tree, i: MkInput): Finding {
  const range = i.range ?? (i.file && i.pointer !== undefined ? rangeOfPointer(tree, i.file, i.pointer) : undefined);
  const identityPath = i.identityPath ?? identityPathOf(tree, i.file, i.pointer);
  const f = makeFinding({ ...i, identityPath, ...(range ? { range } : {}), text: i.text ?? messageText(i.rule, i.template, i.vars ?? {}) });
  if (i.patchFile && f.remediation.patch) f.remediation.file = i.patchFile;
  if (i.fileSha256 && !f.remediation.fileSha256 && i.choices) f.remediation.fileSha256 = i.fileSha256;
  if (i.preconditions) f.remediation.preconditions = i.preconditions;
  if (i.nativeCode) f.nativeCode = i.nativeCode;
  return f;
}

export function valueAt(v: unknown, path: (string | number)[]): unknown {
  let cur = v;
  for (const s of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[s as string];
  }
  return cur;
}

/** Visit every Schema node of a file value (with its path). */
export function eachSchema(value: unknown, rootCtx: string, visit: (node: Record<string, unknown>, path: (string | number)[]) => void): void {
  const walk = (v: unknown, ctx: string, path: (string | number)[]) => {
    if (ctx === 'Opaque') return;
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, elementContext(ctx, i, x), [...path, i])); return; }
    if (!isPlainObject(v)) return;
    if (ctx === 'Schema') visit(v, path);
    for (const [k, x] of Object.entries(v)) walk(x, childContext(ctx, k, x), [...path, k]);
  };
  walk(value, rootCtx, []);
}
