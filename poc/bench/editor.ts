/**
 * H6 bench: a scripted tree editor for reference solutions. Works on repository file texts (so link-comment headers of
 * copy groups survive), writes canonical YAML for the file's kind, and counts the edit steps a solution takes.
 */
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { classifyFor } from '../../src/layout/tree.ts';
import { loadManifest, type Manifest } from '../../src/layout/manifest.ts';
import { clone, codePointCompare } from '../../src/util/canon.ts';
import type { LinkKind } from '../../src/yaml/header.ts';

export type Link = { kind: LinkKind; target: string };

export class Editor {
  readonly files: Record<string, string>;
  readonly manifest: Manifest;
  readonly root: string;
  /** edit steps: one per file written, created or removed */
  steps = 0;
  readonly touched = new Set<string>();

  constructor(files: Record<string, string>) {
    this.files = { ...files };
    const m = loadManifest(files['aspec.yaml'] ?? '').manifest;
    if (!m) throw new Error('bench editor: invalid manifest');
    this.manifest = m;
    this.root = m.layout.root.replace(/\/$/, '');
  }

  repoPath(rel: string): string { return this.root ? `${this.root}/${rel}` : rel; }
  kind(rel: string): string { return classifyFor(rel, this.manifest.layout).kind; }
  has(rel: string): boolean { return this.files[this.repoPath(rel)] !== undefined; }
  /** tree-relative paths under a prefix, in code-point order */
  list(prefix = ''): string[] {
    const r = this.root ? `${this.root}/` : '';
    return Object.keys(this.files).filter((p) => p.startsWith(r + prefix) && p !== 'aspec.yaml').map((p) => p.slice(r.length)).sort(codePointCompare);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  read(rel: string): any {
    const t = this.files[this.repoPath(rel)];
    if (t === undefined) throw new Error(`bench editor: no file ${rel}`);
    return clone(toValue(parseYaml(t)));
  }
  links(rel: string): Link[] {
    const t = this.files[this.repoPath(rel)];
    return t === undefined ? [] : parseYaml(t).header.links.map((l) => ({ kind: l.kind, target: l.target }));
  }
  write(rel: string, value: unknown, links?: Link[]): void {
    const keep = links ?? this.links(rel);
    this.files[this.repoPath(rel)] = serializeValue(value, rootContextForKind(this.kind(rel)), keep.length ? { links: keep } : {});
    this.steps++;
    this.touched.add(rel);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  edit(rel: string, fn: (v: any) => unknown): void {
    const v = this.read(rel);
    const r = fn(v);
    this.write(rel, r === undefined ? v : r);
  }
  setLinks(rel: string, links: Link[]): void { this.write(rel, this.read(rel), links); }
  remove(rel: string): void {
    delete this.files[this.repoPath(rel)];
    this.steps++;
    this.touched.add(rel);
  }
  /** Resolve a relative `$ref` written in `fromRel` to a tree-relative path. */
  resolve(fromRel: string, ref: string): string {
    const segs = fromRel.split('/').slice(0, -1);
    for (const s of ref.split('#')[0]!.split('/')) {
      if (s === '..') segs.pop();
      else if (s !== '.' && s !== '') segs.push(s);
    }
    return segs.join('/');
  }
  /** A copy of `value` (written in `fromRel`) with every relative `$ref` rewritten for a file at `toRel`. */
  rebaseRefs(value: unknown, fromRel: string, toRel: string): unknown {
    const toDir = toRel.split('/').slice(0, -1);
    const walk = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(walk);
      if (!v || typeof v !== 'object') return v;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k === '$ref' && typeof x === 'string' && !x.startsWith('#') && !/^[a-z]+:/.test(x)) {
          const [file, frag] = x.split('#');
          const target = this.resolve(fromRel, file!).split('/');
          let i = 0;
          while (i < toDir.length && i < target.length - 1 && toDir[i] === target[i]) i++;
          const rel = [...toDir.slice(i).map(() => '..'), ...target.slice(i)].join('/');
          out[k] = (rel.startsWith('..') ? rel : `./${rel}`) + (frag !== undefined ? `#${frag}` : '');
        } else out[k] = walk(x);
      }
      return out;
    };
    return walk(value);
  }
}
