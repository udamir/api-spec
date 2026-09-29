/** Related-schema link rules: IS-013 (integrity, with fixes), IS-012 / IS-014 (copy-group drift), IS-006 (duplicate shape). */
import { codePointCompare } from '../../util/canon.ts';
import { relativeLink, type LinkProblem } from '../../layout/linkGraph.ts';
import type { Finding } from '../../report/types.ts';
import type { RepoPath } from '../../store/store.ts';
import type { FileEdit, FixPlan, RuleContext, RuleDefinition } from '../registry.ts';
import { differingPointers } from '../fingerprint.ts';
import { linkAddOp, linkRemoveOp } from '../../scaffold/copy.ts';
import { mk } from './util.ts';

const PARSE = ['IN-001', 'IN-002', 'IN-003', 'IN-004'];

function lineRange(line: number | undefined, raw?: string) {
  return line ? { startLine: line, startCol: 1, endLine: line, endCol: (raw?.length ?? 1) + 1 } : undefined;
}

function headerLine(ctx: RuleContext, file: RepoPath, line?: number) {
  return (ctx.tree.file(file)?.header ?? ctx.tree.file(file)?.parsed?.header)?.links.find((l) => l.line === line);
}

export const IS_013: RuleDefinition = {
  id: 'IS-013', version: 1, family: 'IS', title: 'related-link-integrity', stage: 'graph', level: 'E', configurable: false, disableable: false,
  dependsOn: PARSE, cacheScope: 'document',
  evaluate(ctx) {
    const out: Finding[] = [];
    for (const p of ctx.links.problems) out.push(problemFinding(ctx, p));
    return out;
  },
  fix: {
    fixability: 'safe', gate: 'preserve',
    plan(ctx, findings) {
      const plans: FixPlan[] = [];
      const dangling = new Map<RepoPath, { copies: RepoPath[]; ids: string[] }>();
      for (const f of findings) {
        if (f.remediation.fixability === 'safe' && f.remediation.patch) {
          plans.push({ resolves: [f.id], action: 'update', planned: [], edits: [{ kind: 'patch', file: f.remediation.file ?? f.location.file!, ops: f.remediation.patch }] });
        } else if (f.message.template === 'dangling-origin') {
          const origin = f.related?.[0]?.file;
          if (!origin) continue;
          const d = dangling.get(origin) ?? { copies: [], ids: [] };
          d.copies.push(f.location.file!);
          d.ids.push(f.id);
          dangling.set(origin, d);
        }
      }
      // conditional: promote the first remaining copy to origin and rewrite the members' links
      for (const [missing, d] of dangling) {
        const copies = [...new Set(d.copies)].sort(codePointCompare);
        const neo = copies[0]!;
        const edits: FileEdit[] = [];
        edits.push({ kind: 'patch', file: neo, ops: [linkRemoveOp('copy-of', relativeLink(neo, missing)), ...copies.slice(1).map((c) => linkAddOp('copy', relativeLink(neo, c)))] });
        for (const c of copies.slice(1)) edits.push({ kind: 'patch', file: c, ops: [linkRemoveOp('copy-of', relativeLink(c, missing)), linkAddOp('copy-of', relativeLink(c, neo))] });
        plans.push({ resolves: d.ids, action: 'update', planned: [], edits });
      }
      return plans;
    },
  },
};

function problemFinding(ctx: RuleContext, p: LinkProblem): Finding {
  const t = ctx.tree;
  const line = headerLine(ctx, p.file, p.line);
  const range = lineRange(p.line, line?.raw ?? p.raw);
  const identityPath = `#links/${p.kind}${line ? `/${line.kind} ${line.target}` : ''}`;
  const base = { rule: 'IS-013', level: 'E' as const, file: p.file, range, identityPath, template: p.kind };
  const src = t.file(p.file);
  switch (p.kind) {
    case 'unpaired-outgoing': {
      const back = line?.kind === 'copy-of' ? 'copy' : 'derived';
      const tf = t.file(p.target!);
      return mk(t, { ...base, template: 'unpaired-outgoing', related: [{ file: p.target!, role: 'target' }], fixability: 'safe', action: 'Add the paired link line to the target file.', patch: [linkAddOp(back, relativeLink(p.target!, p.file))], fileSha256: tf?.sha256, patchFile: p.target!, command: 'apicli fix --write --only IS-013' });
    }
    case 'unpaired-incoming':
      return mk(t, { ...base, related: [{ file: p.target!, role: 'target' }], fixability: 'safe', action: 'Remove the paired line whose file no longer links back.', patch: [linkRemoveOp(line!.kind, line!.target)], fileSha256: src?.sha256, command: 'apicli fix --write --only IS-013' });
    case 'missing-target': {
      if (line && (line.kind === 'copy' || line.kind === 'derived')) {
        return mk(t, { ...base, template: 'missing-member', related: [{ file: p.target!, role: 'missing' }], fixability: 'safe', action: 'Remove the paired line of the deleted file.', patch: [linkRemoveOp(line.kind, line.target)], fileSha256: src?.sha256, command: 'apicli fix --write --only IS-013' });
      }
      if (line?.kind === 'copy-of') {
        return mk(t, { ...base, template: 'dangling-origin', related: [{ file: p.target!, role: 'missing-origin' }], fixability: 'conditional', action: 'Promote the remaining copy that comes first in code-point order to origin and rewrite the members’ links.', command: 'apicli fix --write --only IS-013', preconditions: ['the origin file was deleted', 'at least one copy remains'] });
      }
      return mk(t, { ...base, related: p.target ? [{ file: p.target, role: 'missing' }] : undefined, action: 'Point the link at an existing file or remove it.' });
    }
    default:
      return mk(t, { ...base, ...(p.target ? { related: [{ file: p.target, role: 'target' }] } : {}), ...(p.raw ? { actual: p.raw } : {}), action: 'Correct the link lines by hand (HLD §2.7).' });
  }
}

/** IS-012 reference-member selection (HLD §5.3, DD §6.10.4). */
export function referenceMember(members: RepoPath[], origin: RepoPath, fps: Map<RepoPath, string>, changedSince?: Record<RepoPath, number>): RepoPath {
  if (changedSince) {
    const changed = members.filter((m) => changedSince[m] !== undefined);
    if (changed.length) {
      const best = Math.max(...changed.map((m) => changedSince[m]!));
      const top = changed.filter((m) => changedSince[m] === best).sort(codePointCompare);
      return top.includes(origin) ? origin : top[0]!;
    }
  }
  const counts = new Map<string, number>();
  for (const m of members) counts.set(fps.get(m)!, (counts.get(fps.get(m)!) ?? 0) + 1);
  const max = Math.max(...counts.values());
  const winners = [...counts].filter(([, c]) => c === max).map(([fp]) => fp);
  if (winners.length !== 1) return origin;
  const fp = winners[0]!;
  if (fps.get(origin) === fp) return origin;
  return members.filter((m) => fps.get(m) === fp).sort(codePointCompare)[0]!;
}

export const IS_012: RuleDefinition = {
  id: 'IS-012', version: 1, family: 'IS', title: 'copy-group-drift', stage: 'graph', level: 'W', configurable: true, disableable: true,
  dependsOn: [...PARSE, 'RF-002'], cacheScope: 'document',
  evaluate: (ctx) => drift(ctx, 'IS-012'),
};

export const IS_014: RuleDefinition = {
  id: 'IS-014', version: 1, family: 'IS', title: 'copy-annotation-drift', stage: 'graph', level: 'I', configurable: true, disableable: true,
  dependsOn: [...PARSE, 'RF-002'], cacheScope: 'document',
  evaluate: (ctx) => drift(ctx, 'IS-014'),
};

function drift(ctx: RuleContext, rule: 'IS-012' | 'IS-014'): Finding[] {
  const out: Finding[] = [];
  for (const g of [...ctx.links.groups.values()].sort((a, b) => codePointCompare(a.origin, b.origin))) {
    if (!g.members.length || !ctx.tree.file(g.origin)) continue;
    const all = [g.origin, ...g.members].filter((m) => ctx.tree.file(m)?.value !== undefined);
    const copyFp = new Map(all.map((m) => [m, ctx.fp.fingerprint(m, 'copy')]));
    const structuralDrift = new Set(copyFp.values()).size > 1;
    if (rule === 'IS-012' && !structuralDrift) continue;
    if (rule === 'IS-014' && structuralDrift) continue;
    const mode = rule === 'IS-012' ? 'copy' : 'copy+annotations';
    const fps = rule === 'IS-012' ? copyFp : new Map(all.map((m) => [m, ctx.fp.fingerprint(m, 'copy+annotations')]));
    if (new Set(fps.values()).size <= 1) continue;
    const ref = referenceMember(all, g.origin, fps, ctx.changedSince);
    const refForm = ctx.fp.normalized(ref, mode);
    for (const m of all) {
      if (fps.get(m) === fps.get(ref)) continue;
      const ptrs = differingPointers(refForm, ctx.fp.normalized(m, mode));
      out.push(mk(ctx.tree, {
        rule, level: rule === 'IS-012' ? 'W' : 'I', file: m, pointer: '', template: rule === 'IS-012' ? 'copy-drift' : 'annotation-drift',
        vars: { count: ptrs.length }, actual: ptrs,
        related: [{ file: ref, role: 'reference-member' }, ...(ref !== g.origin ? [{ file: g.origin, role: 'origin' }] : [])],
        action: rule === 'IS-012' ? 'Apply the missing change to the other members, or turn this member into a derived schema.' : 'Apply the documentation change to the other members, or keep the difference on purpose.',
      }));
    }
  }
  return out;
}

export const IS_006: RuleDefinition = {
  id: 'IS-006', version: 1, family: 'IS', title: 'duplicate-shape', stage: 'graph', level: 'I', configurable: true, disableable: true,
  dependsOn: [...PARSE, 'RF-002'], cacheScope: 'document',
  evaluate(ctx) {
    const out: Finding[] = [];
    const t = ctx.tree;
    const linked = (p: RepoPath) => ctx.links.groupOf.has(p) || ctx.links.derivedFrom.has(p) || ctx.links.outgoing.has(p) || [...ctx.links.groups.values()].some((g) => g.derived.includes(p));
    const unlinked = t.schemaFiles().filter((f) => f.kind === 'local-schema' && f.value && typeof f.value === 'object' && 'properties' in (f.value as object) && !linked(f.path));
    const byFp = new Map<string, RepoPath[]>();
    for (const f of unlinked) {
      const fp = ctx.fp.fingerprint(f.path, 'structural');
      byFp.set(fp, [...(byFp.get(fp) ?? []), f.path]);
    }
    const groupFp = new Map<string, RepoPath>();
    for (const g of [...ctx.links.groups.values()].sort((a, b) => codePointCompare(a.origin, b.origin))) {
      if (!g.members.length || !t.file(g.origin)?.value) continue;
      const fp = ctx.fp.fingerprint(g.origin, 'structural');
      if (!groupFp.has(fp)) groupFp.set(fp, g.origin);
    }
    for (const [fp, files] of byFp) {
      const origin = groupFp.get(fp);
      const ops = new Set(files.map((f) => t.file(f)!.operationId));
      if (!origin && ops.size < 2) continue;
      for (const f of files.sort(codePointCompare)) {
        const others = files.filter((x) => x !== f);
        const src = t.file(f)!;
        const fnd = mk(t, {
          rule: 'IS-006', level: 'I', file: f, pointer: '', template: origin ? 'duplicate-of-group' : 'duplicate-shape', vars: { count: others.length },
          related: [...(origin ? [{ file: origin, role: 'group-origin' }] : []), ...others.map((o) => ({ file: o, role: 'same-structure' }))],
          action: origin ? 'If this schema describes the same domain object, link it to the group with the listed patch; equal structure alone is not proof.' : 'None required; link the schemas only if they describe the same domain object.',
          ...(origin ? {
            choices: [{ label: 'link as a copy of the group origin', patch: [linkAddOp('copy-of', relativeLink(f, origin))], command: `apicli patch ${f} --from-report <report.json> --finding <id> --choice 0 --write` }],
            fileSha256: src.sha256,
          } : {}),
        });
        if (fnd.remediation.choices) fnd.remediation.choices = fnd.remediation.choices.map((c) => ({ ...c, ...(c.command ? { command: c.command.replace('<id>', fnd.id) } : {}) }));
        out.push(fnd);
      }
    }
    return out;
  },
};

export const LINK_RULES: RuleDefinition[] = [IS_006, IS_012, IS_013, IS_014];
