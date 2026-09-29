/**
 * api-ref-bundler 0.5.1 adapter (DD §6.13.2 step 3, §6.15 step 4; M-15). Track A3.
 *
 * - The resolver reads only from an in-memory snapshot (the caller loads files through the store with the boundary check).
 * - Provenance: every crawl root (the entry, each hoisted component and each inlined external value) is recorded as
 *   `bundled pointer → { file, pointer }` from the `onCrawl` hook state (`state.path`, last `refNodes` entry).
 * - `onError` is mapped to RF-002 findings with the reference chain (`state.refNodes`).
 */
import { bundle as refBundle } from 'api-ref-bundler';
import { posix } from 'node:path';
import { clone, isPlainObject, pointerOf } from '../util/canon.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { assemble } from '../assemble/assemble.ts';
import type { Tree } from '../layout/tree.ts';
import type { BundleFn, Obj } from './types.ts';

export interface SourceLoc { file: string; pointer: string }

export interface BundleOutcome {
  doc: Obj;
  provenance: Map<string, SourceLoc>;
  findings: Finding[];
  ms: number;
  /** files the resolver was asked for, in order */
  reads: string[];
}

interface CrawlCtxLike { path: (string | number)[]; state: { baseFile: string; path: (string | number)[]; refNodes: { ref: string; pointer: string }[] } }

function splitRef(ref: string): SourceLoc {
  const i = ref.indexOf('#');
  return i < 0 ? { file: ref, pointer: '' } : { file: ref.slice(0, i), pointer: ref.slice(i + 1) };
}

export interface BundleOptions {
  bundler?: BundleFn;
  /** bundler crawl rules; `{}` disables hoisting (every external reference is inlined) */
  rules?: object;
}

/** Bundle `entry` from an in-memory file map. Values are cloned before they are handed to the bundler. */
export async function bundleFiles(entry: string, files: Map<string, unknown>, o: BundleOptions = {}): Promise<BundleOutcome> {
  const t0 = performance.now();
  const provenance = new Map<string, SourceLoc>();
  const findings: Finding[] = [];
  const reads: string[] = [];
  const resolver = async (p: string): Promise<object> => {
    reads.push(p);
    const v = files.get(p);
    if (v === undefined) throw new Error(`not in snapshot: ${p}`);
    return (typeof v === 'string' ? v : clone(v)) as object;
  };
  const hooks = {
    onCrawl: (_v: unknown, ctx: CrawlCtxLike) => {
      if (ctx.path.length !== 0) return;
      const last = ctx.state.refNodes[ctx.state.refNodes.length - 1];
      if (!last) return;
      const out = pointerOf(ctx.state.path.map(String));
      if (!provenance.has(out)) provenance.set(out, splitRef(last.ref));
    },
    onError: (message: string, ctx: CrawlCtxLike) => {
      const chain = ctx.state.refNodes.map((r) => splitRef(r.ref));
      const at = pointerOf([...ctx.state.path, ...ctx.path].map(String));
      const src = chain[chain.length - 1] ?? { file: entry, pointer: '' };
      const aux = [...ctx.state.path, ...ctx.path].some((p) => String(p).startsWith('x-'));
      findings.push(makeFinding({
        rule: aux ? 'RF-007' : 'RF-002', level: aux ? 'W' : 'E', file: src.file, pointer: src.pointer + pointerOf(ctx.path.map(String)),
        template: 'reference-target-missing', text: `Reference target does not exist: ${message.replace(/^Cannot resolve: /, '')}.`,
        actual: message, related: chain.map((c) => ({ file: c.file, pointer: c.pointer, role: 'reference-chain' })),
        identityPath: at,
      }));
    },
  };
  const bundler = o.bundler ?? (refBundle as unknown as BundleFn);
  const doc = (await bundler(entry, resolver, { hooks, ...(o.rules ? { rules: o.rules } : {}) })) as Obj;
  return { doc, provenance, findings, ms: performance.now() - t0, reads };
}

/**
 * Bundle example inlining for a tree (DD §6.15 step 4): assemble with example `$ref`s kept, then inline every external
 * (file) reference with api-ref-bundler, keeping internal `#/components/...` references. Missing example files → RF-002.
 */
export async function bundleTreeExamples(tree: Tree, o: BundleOptions = {}): Promise<BundleOutcome & { rootPath: string }> {
  const a = assemble(tree, { keepExampleRefs: true });
  const rootPath = tree.repo('openapi.yaml');
  const files = new Map<string, unknown>();
  files.set(rootPath, a.doc);
  for (const f of tree.files.values()) if (f.value !== undefined && f.path !== rootPath) files.set(f.path, f.value);
  const out = await bundleFiles(rootPath, files, { ...o, rules: o.rules ?? {} });
  return { ...out, rootPath };
}

/** Relative reference from one file to another (posix, with a leading `./`). */
export function relRef(fromFile: string, toFile: string): string {
  let r = posix.relative(posix.dirname(fromFile), toFile);
  if (!r.startsWith('.')) r = './' + r;
  return r;
}

export function isRemote(p: string): boolean {
  return /^https?:\/\//i.test(p);
}

/** All `$ref` strings of a value with their JSON paths. */
export function collectAllRefs(v: unknown, path: (string | number)[] = [], out: { ref: string; path: (string | number)[] }[] = []): { ref: string; path: (string | number)[] }[] {
  if (Array.isArray(v)) v.forEach((x, i) => collectAllRefs(x, [...path, i], out));
  else if (isPlainObject(v)) {
    if (typeof v.$ref === 'string') out.push({ ref: v.$ref, path });
    for (const [k, x] of Object.entries(v)) if (k !== '$ref') collectAllRefs(x, [...path, k], out);
  }
  return out;
}
