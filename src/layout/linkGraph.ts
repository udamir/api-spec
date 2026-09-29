import { posix } from 'node:path';
import { codePointCompare } from '../util/canon.ts';
import type { LinkKind } from '../yaml/header.ts';
import type { RepoPath } from '../store/store.ts';
import type { Tree, TreeFileKind } from './tree.ts';

/** Related-schema link graph (HLD §2.7, DD §6.4.5). */
export interface CopyGroup { origin: RepoPath; members: RepoPath[]; derived: RepoPath[] }

export type LinkProblemKind =
  | 'malformed' | 'missing-target' | 'unpaired-outgoing' | 'unpaired-incoming' | 'copy-with-copies' | 'origin-with-copy-of'
  | 'two-outgoing' | 'wrong-target-kind' | 'dangling-group';

export interface LinkProblem { kind: LinkProblemKind; file: RepoPath; line?: number; target?: RepoPath; raw?: string }

export interface LinkGraph {
  groups: Map<RepoPath, CopyGroup>;
  groupOf: Map<RepoPath, RepoPath>;
  derivedFrom: Map<RepoPath, RepoPath>;
  outgoing: Map<RepoPath, { kind: 'copy-of' | 'derived-from'; target: RepoPath }>;
  problems: LinkProblem[];
}

export function resolveLink(from: RepoPath, target: string): RepoPath {
  return posix.normalize(posix.join(posix.dirname(from), target));
}

export function relativeLink(from: RepoPath, to: RepoPath): string {
  let r = posix.relative(posix.dirname(from), to);
  if (!r.startsWith('.')) r = './' + r;
  return r;
}

const COPY_TARGET_KINDS = new Set<TreeFileKind>(['local-schema', 'shared-enum', 'shared-type', 'shared-error', 'shared-exception', 'export']);
const DERIVED_TARGET_KINDS = new Set<TreeFileKind>(['shared-enum', 'shared-type', 'shared-error', 'shared-exception', 'local-schema']);

export function buildLinkGraph(tree: Tree): LinkGraph {
  const g: LinkGraph = { groups: new Map(), groupOf: new Map(), derivedFrom: new Map(), outgoing: new Map(), problems: [] };
  const incoming = new Map<RepoPath, { kind: LinkKind; from: RepoPath }[]>();
  const declared = new Map<RepoPath, { kind: LinkKind; target: RepoPath; line: number }[]>();
  const files = tree.schemaFiles().sort((a, b) => codePointCompare(a.path, b.path));
  for (const f of files) {
    const h = f.header ?? f.parsed?.header;
    if (!h) continue;
    for (const m of h.malformed) g.problems.push({ kind: 'malformed', file: f.path, line: m.line, raw: m.raw });
    const lines = h.links.map((l) => ({ kind: l.kind, target: resolveLink(f.path, l.target), line: l.line }));
    declared.set(f.path, lines);
    const out = lines.filter((l) => l.kind === 'copy-of' || l.kind === 'derived-from');
    if (out.length > 1) g.problems.push({ kind: 'two-outgoing', file: f.path, line: out[1]!.line });
    for (const l of lines) {
      const tf = tree.file(l.target);
      if (!tf) { g.problems.push({ kind: 'missing-target', file: f.path, line: l.line, target: l.target }); continue; }
      if (l.kind === 'copy-of' || l.kind === 'derived-from') {
        const okKinds = l.kind === 'copy-of' ? COPY_TARGET_KINDS : DERIVED_TARGET_KINDS;
        if (!okKinds.has(tf.kind)) g.problems.push({ kind: 'wrong-target-kind', file: f.path, line: l.line, target: l.target });
        if (!g.outgoing.has(f.path)) g.outgoing.set(f.path, { kind: l.kind, target: l.target });
        incoming.set(l.target, [...(incoming.get(l.target) ?? []), { kind: l.kind, from: f.path }]);
      }
    }
  }
  // pairing checks
  for (const [file, lines] of declared) {
    for (const l of lines) {
      if (l.kind === 'copy-of' || l.kind === 'derived-from') {
        const back = l.kind === 'copy-of' ? 'copy' : 'derived';
        const t = declared.get(l.target) ?? [];
        if (tree.file(l.target) && !t.some((x) => x.kind === back && x.target === file)) g.problems.push({ kind: 'unpaired-outgoing', file, line: l.line, target: l.target });
      } else {
        const fwd = l.kind === 'copy' ? 'copy-of' : 'derived-from';
        const t = declared.get(l.target) ?? [];
        if (tree.file(l.target) && !t.some((x) => x.kind === fwd && x.target === file)) g.problems.push({ kind: 'unpaired-incoming', file, line: l.line, target: l.target });
      }
    }
    const hasCopyOf = lines.some((l) => l.kind === 'copy-of');
    const hasCopies = lines.some((l) => l.kind === 'copy');
    if (hasCopyOf && hasCopies) g.problems.push({ kind: 'copy-with-copies', file });
  }
  // origin with copy-of: a file that is a copy-of target and itself has copy-of.
  // E-02 fix: when the file also declares `copy` lines, the same star violation is already reported once as
  // copy-with-copies (in paired form the two HLD conditions describe the same chain), so it is not reported twice.
  for (const [target, ins] of incoming) {
    const declaresCopies = (declared.get(target) ?? []).some((l) => l.kind === 'copy');
    if (ins.some((i) => i.kind === 'copy-of') && g.outgoing.get(target)?.kind === 'copy-of' && !declaresCopies) g.problems.push({ kind: 'origin-with-copy-of', file: target });
  }
  // E-02 fix: a derived-from target is a file under shared/ or a copy group's origin (HLD §2.7); a local schema
  // that is not an origin (no incoming copy-of) is a wrong target kind.
  for (const [file, out] of g.outgoing) {
    if (out.kind !== 'derived-from') continue;
    const tf = tree.file(out.target);
    const isOrigin = (incoming.get(out.target) ?? []).some((i) => i.kind === 'copy-of');
    if (tf && tf.kind === 'local-schema' && !isOrigin && !g.problems.some((p) => p.kind === 'wrong-target-kind' && p.file === file)) {
      g.problems.push({ kind: 'wrong-target-kind', file, target: out.target, line: (declared.get(file) ?? []).find((l) => l.kind === 'derived-from')?.line });
    }
  }
  // groups
  for (const [target, ins] of incoming) {
    const copies = ins.filter((i) => i.kind === 'copy-of').map((i) => i.from).sort(codePointCompare);
    const derived = ins.filter((i) => i.kind === 'derived-from').map((i) => i.from).sort(codePointCompare);
    if (copies.length && g.outgoing.get(target)?.kind !== 'copy-of') {
      g.groups.set(target, { origin: target, members: copies, derived });
      g.groupOf.set(target, target);
      for (const c of copies) g.groupOf.set(c, target);
    }
    for (const d of derived) g.derivedFrom.set(d, target);
    if (!copies.length && derived.length && !g.groups.has(target)) {
      g.groups.set(target, { origin: target, members: [], derived });
    }
  }
  return g;
}
