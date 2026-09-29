/**
 * Runner (DD §6.10.2, M-34): stages in order, rules in ID order within a stage, coverage per rule, blocking with
 * `blocks`/`blockedBy`, ownership suppression, manifest severity and exceptions, changed-file reporting filter,
 * incremental cache.
 */
import { codePointCompare, sha256 } from '../util/canon.ts';
import { buildGraph } from '../graph/graph.ts';
import { buildLinkGraph } from '../layout/linkGraph.ts';
import { sortFindings, type Finding, type FindingInput } from '../report/types.ts';
import { APICLI_VERSION } from '../report/envelope.ts';
import { resolveRelative, type RepoPath } from '../store/store.ts';
import type { Tree } from '../layout/tree.ts';
import type { CheckOptions, CheckResult, Coverage } from './types.ts';
import { STAGES, type Registry, type RuleContext, type RuleDefinition } from './registry.ts';
import { createFingerprinter } from './fingerprint.ts';
import { buildLintDocument, type LintDocument } from './lintDoc.ts';
import { codesFor } from './engines/ruleMap.ts';
import type { EngineRun, LintEngine } from './engines/types.ts';
import { LintCache, runKeyOf } from './cache.ts';
import { makeFinding } from '../report/types.ts';

/** Decision 4 (E-13, poc/E-13/decision-4.md): Redocly is the primary lint engine; Spectral stays selectable. */
export const PRIMARY_ENGINE: 'spectral' | 'redocly' = 'redocly';

export interface RunOutput { result: CheckResult; ctx: RuleContext; findingsByRule: Map<string, Finding[]>; cache?: LintCache }

async function loadEngine(name: 'spectral' | 'redocly'): Promise<LintEngine> {
  if (name === 'spectral') return new (await import('./engines/spectral.ts')).SpectralEngine();
  return new (await import('./engines/redocly.ts')).RedoclyEngine();
}

function toFinding(x: Finding | FindingInput): Finding {
  return 'id' in x && 'location' in x ? (x as Finding) : makeFinding(x as FindingInput);
}

export async function runRules(tree: Tree, registry: Registry, opts: CheckOptions = {}): Promise<RunOutput> {
  const graph = buildGraph(tree);
  const links = buildLinkGraph(tree);
  const fp = createFingerprinter(tree, links);
  const engineName = opts.engine ?? PRIMARY_ENGINE;
  let ld: LintDocument | undefined;
  let engineP: Promise<EngineRun | undefined> | undefined;
  const internalDefects: string[] = [];
  const engineRuleIds = registry.all().filter((r) => r.stage === 'engine').map((r) => r.id);
  let engineVersion = 'none';
  let engine: LintEngine | undefined;
  if (engineName !== 'none') { engine = await loadEngine(engineName); engineVersion = `${engine.name}@${engine.version}`; }

  let cache: LintCache | undefined;
  if (opts.cacheDir && !opts.noCache) {
    const runKey = runKeyOf({
      apicliVersion: APICLI_VERSION,
      ruleVersions: registry.all().map((r) => `${r.id}@${r.version}`),
      manifestDigest: sha256(JSON.stringify(tree.manifest)),
      engineVersion,
    });
    cache = new LintCache(opts.cacheDir, runKey, opts.onBoundary);
  }

  let currentUnsupported: string[] = [];
  let currentBlocked = new Set<RepoPath>();
  const ctx: RuleContext = {
    tree, graph, links, fp,
    asOf: opts.asOf ?? '1970-01-01T00:00:00Z',
    lintDoc: () => (ld ??= buildLintDocument(tree)),
    engine: () => (engineP ??= (async () => {
      if (!engine) return undefined;
      const doc = ctx.lintDoc();
      const codes = codesFor(engine.name, engineRuleIds);
      const key = `engine\0${engineVersion}\0${codes.join(',')}\0${doc.digest}`;
      const cached = cache?.get<EngineRun>(key);
      if (cached) return cached;
      const run = await engine.run({ text: doc.text, value: doc.doc, uri: doc.uri }, { codes });
      if (run.refused.length) internalDefects.push(`lint engine ${engine.name} tried to resolve ${run.refused.length} reference(s); the resolver refused them`);
      else cache?.put(key, { ...run, ms: 0 });
      return run;
    })()),
    ...(opts.changedSince ? { changedSince: opts.changedSince } : {}),
    isBlocked: (f) => currentBlocked.has(f),
    unsupported: (r) => { if (!currentUnsupported.includes(r)) currentUnsupported.push(r); },
  };

  const findingsByRule = new Map<string, Finding[]>();
  const coverage: Coverage[] = [];
  let incomplete = false;
  const sortedFiles = [...tree.files.values()].sort((a, b) => codePointCompare(a.path, b.path));
  const closureMemo = new Map<RepoPath, string>();
  const closureKey = (file: RepoPath): string => {
    const m = closureMemo.get(file);
    if (m) return m;
    const cl = [...graph.closure([file])].sort(codePointCompare);
    const parts = cl.map((p) => `${p}\t${tree.file(p)?.sha256 ?? '-'}`);
    for (const p of cl) for (const e of graph.out.get(p) ?? []) if (e.error) parts.push(`!${p}\t${e.raw}\t${e.error}`);
    const k = sha256(parts.join('\n'));
    closureMemo.set(file, k);
    return k;
  };

  for (const stage of STAGES) {
    for (const rule of topoOrder(registry.byStage(stage))) {
      const deps = rule.dependsOn.flatMap((d) => ((STAGES as string[]).includes(d) ? registry.byStage(d as never).map((r) => r.id) : [d]));
      const blockers = deps.flatMap((d) => findingsByRule.get(d) ?? []).filter((f) => f.level === 'E');
      currentBlocked = new Set(blockers.map((b) => b.location.file).filter((x): x is string => !!x));
      const unknownBlock = blockers.some((b) => !b.location.file);
      currentUnsupported = [];
      const cov: Coverage = { rule: rule.id, state: 'completed' };
      const total = rule.stage === 'engine' || rule.stage === 'assembled' || unknownBlock;
      if (blockers.length) {
        for (const b of blockers) b.blocks = [...new Set([...(b.blocks ?? []), rule.id])].sort(codePointCompare);
        cov.blockedBy = [...new Set(blockers.map((b) => b.id))].sort(codePointCompare);
        cov.blockedFiles = [...currentBlocked].sort(codePointCompare);
        if (total) {
          cov.state = 'blocked';
          cov.reason = `blocked by ${[...new Set(blockers.map((b) => b.rule))].sort(codePointCompare).join(', ')}`;
          coverage.push(cov);
          findingsByRule.set(rule.id, []);
          continue;
        }
        cov.reason = `partially blocked: ${currentBlocked.size} file(s) skipped`;
      }
      let found: Finding[] = [];
      try {
        found = await evaluateRule(rule, ctx, sortedFiles.filter((f) => !currentBlocked.has(f.path)), cache, closureKey);
      } catch (e) {
        cov.state = 'failed';
        cov.reason = `${rule.mandatory ? 'mandatory rule' : 'rule'} threw: ${(e as Error).message}`.slice(0, 300);
        if (rule.mandatory) incomplete = true;
        coverage.push(cov);
        findingsByRule.set(rule.id, []);
        continue;
      }
      found = found.filter((f) => !f.location.file || !currentBlocked.has(f.location.file));
      if (currentUnsupported.length) { cov.state = 'unsupported'; cov.reason = currentUnsupported.slice(0, 5).join('; ') + (currentUnsupported.length > 5 ? `; and ${currentUnsupported.length - 5} more` : ''); }
      coverage.push(cov);
      findingsByRule.set(rule.id, found);
    }
  }
  cache?.flush();
  if (internalDefects.length) {
    for (const r of engineRuleIds) {
      const c = coverage.find((x) => x.rule === r);
      if (c) { c.state = 'failed'; c.reason = internalDefects[0]; }
    }
  }

  // ownership suppression (tree runs only)
  const suppressed = new Map<string, string>();
  if (opts.ownership !== false) for (const r of registry.all()) for (const s of r.owner?.suppresses ?? []) suppressed.set(s, r.id);
  let findings: Finding[] = [];
  for (const [id, fs] of findingsByRule) {
    if (suppressed.has(id)) {
      const c = coverage.find((x) => x.rule === id);
      if (c && c.state === 'completed' && fs.length) c.reason = `${fs.length} finding(s) suppressed: owned by ${suppressed.get(id)}`;
      continue;
    }
    findings.push(...fs);
  }
  // manifest severity overrides and lint exceptions
  const sev = tree.manifest.lint.severity;
  const day = ctx.asOf.slice(0, 10);
  findings = findings.flatMap((f) => {
    const rule = registry.get(f.rule);
    const o = sev[f.rule];
    if (o && rule?.configurable) {
      if (o === 'off') return rule.disableable ? [] : [f];
      if (o === 'E' || o === 'W' || o === 'I') f = { ...f, level: o };
    }
    const ex = tree.manifest.lint.exceptions.find((x) => x.rule === f.rule && x.file === f.location.file && (x.pointer === undefined || x.pointer === f.location.pointer));
    if (ex && rule?.disableable !== false && (!ex.expires || ex.expires >= day)) return [];
    return [f];
  });
  // rule selection (--rules)
  const selected = registry.select(opts.rules);
  findings = findings.filter((f) => selected.has(f.rule) || !registry.get(f.rule));
  const cov = coverage.filter((c) => selected.has(c.rule));
  const unfilteredCount = findings.length;
  if (opts.changedFiles) findings = filterChanged(tree, graph, findings, opts.changedFiles);
  findings = sortFindings(findings);
  const blocking = findings.some((f) => f.level === 'E' || f.level === 'N' || (opts.strict && f.level === 'W'));
  const result: CheckResult = {
    findings, coverage: cov, passed: !blocking && !incomplete && !internalDefects.length,
    ...(incomplete ? { incomplete } : {}), ...(internalDefects.length ? { internalDefects } : {}), unfilteredCount,
  };
  return { result, ctx, findingsByRule, ...(cache ? { cache } : {}) };
}

/** ID order within a stage, but every rule after the same-stage rules it depends on. */
function topoOrder(rules: RuleDefinition[]): RuleDefinition[] {
  const ids = new Set(rules.map((r) => r.id));
  const done = new Set<string>();
  const out: RuleDefinition[] = [];
  const byId = new Map(rules.map((r) => [r.id, r]));
  const visit = (r: RuleDefinition) => {
    if (done.has(r.id)) return;
    done.add(r.id);
    for (const d of r.dependsOn) if (ids.has(d)) visit(byId.get(d)!);
    out.push(r);
  };
  for (const r of rules) visit(r);
  return out;
}

async function evaluateRule(rule: RuleDefinition, ctx: RuleContext, files: import('../layout/tree.ts').TreeFile[], cache: LintCache | undefined, closureKey: (f: RepoPath) => string): Promise<Finding[]> {
  if (rule.evaluateFile) {
    const out: Finding[] = [];
    for (const f of files) {
      if (rule.appliesTo && !rule.appliesTo(f)) continue;
      const key = rule.cacheScope === 'file' ? `f\0${rule.id}@${rule.version}\0${f.path}\0${f.sha256}` : rule.cacheScope === 'closure' ? `c\0${rule.id}@${rule.version}\0${f.path}\0${closureKey(f.path)}` : undefined;
      const hit = key ? cache?.get<{ f: Finding[]; u: string[] }>(key) : undefined;
      if (hit) { out.push(...structuredClone(hit.f)); for (const u of hit.u) ctx.unsupported(u); continue; }
      const orig = ctx.unsupported;
      const local: string[] = [];
      ctx.unsupported = (r) => { local.push(r); orig(r); };
      const got = rule.evaluateFile(ctx, f).map(toFinding);
      ctx.unsupported = orig;
      if (key) cache?.put(key, structuredClone({ f: got, u: local }));
      out.push(...got);
    }
    return out;
  }
  return (await rule.evaluate!(ctx)).map(toFinding);
}

/** `--changed-since` / `--staged` reporting filter (HLD §5.1): a location in a changed file, or a primary file that references a changed file directly or transitively. */
export function filterChanged(tree: Tree, graph: ReturnType<typeof buildGraph>, findings: Finding[], changed: RepoPath[]): Finding[] {
  const ch = new Set(changed);
  const reachesChanged = new Map<RepoPath, boolean>();
  const reaches = (file: RepoPath): boolean => {
    const m = reachesChanged.get(file);
    if (m !== undefined) return m;
    reachesChanged.set(file, false);
    let r = false;
    for (const e of graph.out.get(file) ?? []) {
      let target = e.to;
      if (!target && e.error === 'missing') { try { target = resolveRelative(file, e.raw, tree.root); } catch { /* boundary */ } }
      if (!target) continue;
      if (ch.has(target) || (tree.file(target) && reaches(target))) { r = true; break; }
    }
    reachesChanged.set(file, r);
    return r;
  };
  return findings.filter((f) => {
    const files = [f.location.file, ...(f.related ?? []).map((x) => x.file)].filter((x): x is string => !!x);
    if (files.some((x) => ch.has(x))) return true;
    return !!f.location.file && reaches(f.location.file);
  });
}

