/**
 * RFC 6902 JSON Patch applied to the comment-preserving YAML AST (DD §6.12.6 step 3, M-41).
 * Used by both `apicli patch` and every single-file fix, so a fix and its exported patch produce identical bytes.
 *
 * Extension: paths under `/@links` address the related-schema link header (HLD §2.7), which is not part of the YAML
 * value: `add /@links/-` with `{kind, target}`, `remove` or `test` `/@links/<kind> <target>` (pointer-escaped).
 */
import { deepEqual, getAt, parsePointer } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { classify } from '../layout/tree.ts';
import { parseYaml, isMap, isSeq } from '../yaml/parse.ts';
import { serializeDoc } from '../yaml/serialize.ts';
import { insertAt, insertElement, nodeAt, removeAt, setAt } from '../yaml/edit.ts';
import { LINK_KINDS, type LinkKind } from '../yaml/header.ts';
import type { JsonPatchOp } from '../report/types.ts';

export class PatchError extends Error {
  constructor(readonly code: 'test-failed' | 'invalid-path' | 'unparsable' | 'unsupported', message: string) { super(message); }
}

export const LINKS_PREFIX = '/@links';

/** Root context of a file from its tree-relative path (e.g. `operations/x/operation.yaml`). */
export function rootContextForRel(rel: string, templatesDir = 'templates'): string {
  return rootContextForKind(classify(rel, templatesDir).kind);
}

export function applyPatchToText(text: string, rootCtx: string, ops: JsonPatchOp[]): string {
  const p = parseYaml(text);
  if (!p.ok) throw new PatchError('unparsable', `file does not parse: ${p.diagnostics.map((d) => d.rule).join(', ')}`);
  const doc = p.doc;
  const links: { kind: LinkKind; target: string }[] = p.header.links.map((l) => ({ kind: l.kind, target: l.target }));
  const value = () => doc.toJS({ maxAliasCount: 0 }) as unknown;
  for (const op of ops) {
    if (op.path === LINKS_PREFIX || op.path.startsWith(LINKS_PREFIX + '/')) {
      applyLinkOp(links, op);
      continue;
    }
    let segs: string[];
    try { segs = parsePointer(op.path); } catch { throw new PatchError('invalid-path', `invalid pointer ${op.path}`); }
    switch (op.op) {
      case 'test': {
        const cur = getAt(value(), segs);
        if (!deepEqual(cur, op.value)) throw new PatchError('test-failed', `test failed at ${op.path}`);
        break;
      }
      case 'remove': {
        if (getAt(value(), segs) === undefined) throw new PatchError('invalid-path', `nothing to remove at ${op.path}`);
        removeAt(doc, segs);
        break;
      }
      case 'replace': {
        if (segs.length && getAt(value(), segs) === undefined) throw new PatchError('invalid-path', `nothing to replace at ${op.path}`);
        setAt(doc, segs, op.value);
        break;
      }
      case 'add': add(doc, segs, op.value, op.path); break;
      case 'move': case 'copy': {
        if (op.from === undefined) throw new PatchError('invalid-path', `${op.op} without from`);
        const fs = parsePointer(op.from);
        const v = getAt(value(), fs);
        if (v === undefined) throw new PatchError('invalid-path', `nothing at ${op.from}`);
        if (op.op === 'move') removeAt(doc, fs);
        add(doc, segs, v, op.path);
        break;
      }
      default: throw new PatchError('unsupported', `unsupported op`);
    }
  }
  return serializeDoc(doc, rootCtx, { comments: p.header.comments, links, malformed: p.header.malformed });
}

function add(doc: ReturnType<typeof parseYaml>['doc'], segs: string[], v: unknown, path: string): void {
  if (!segs.length) { setAt(doc, [], v); return; }
  const parentPath = segs.slice(0, -1);
  const last = segs[segs.length - 1]!;
  const parent = parentPath.length ? nodeAt(doc, parentPath) : doc.contents;
  if (isSeq(parent)) {
    const i = last === '-' ? undefined : Number(last);
    if (i !== undefined && (!Number.isInteger(i) || i < 0 || i > parent.items.length)) throw new PatchError('invalid-path', `bad index at ${path}`);
    insertElement(doc, parentPath, v, i);
  } else if (isMap(parent)) {
    if (parent.has(last)) setAt(doc, segs, v);
    else insertAt(doc, parentPath, last, v);
  } else throw new PatchError('invalid-path', `no container at ${path}`);
}

function applyLinkOp(links: { kind: LinkKind; target: string }[], op: JsonPatchOp): void {
  const rest = op.path.slice(LINKS_PREFIX.length + 1);
  if (op.op === 'add' && rest === '-') {
    const v = op.value as { kind?: string; target?: string } | undefined;
    if (!v || !LINK_KINDS.includes(v.kind as LinkKind) || typeof v.target !== 'string' || /\s/.test(v.target)) throw new PatchError('invalid-path', 'bad link value');
    if (!links.some((l) => l.kind === v.kind && l.target === v.target)) links.push({ kind: v.kind as LinkKind, target: v.target });
    return;
  }
  const key = rest.replace(/~1/g, '/').replace(/~0/g, '~');
  const sp = key.indexOf(' ');
  const kind = key.slice(0, sp);
  const target = key.slice(sp + 1);
  const i = links.findIndex((l) => l.kind === kind && l.target === target);
  if (op.op === 'test') { if (i < 0) throw new PatchError('test-failed', `link line missing: ${kind}`); return; }
  if (op.op === 'remove') { if (i < 0) throw new PatchError('invalid-path', `link line missing: ${kind}`); links.splice(i, 1); return; }
  throw new PatchError('unsupported', `unsupported link operation ${op.op}`);
}
