/**
 * Rule registry (DD §6.10.1, M-34). Validated at start-up: unique IDs, acyclic `dependsOn`, every rule documented.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codePointCompare } from '../util/canon.ts';
import type { Finding, FindingInput, JsonPatchOp, Level } from '../report/types.ts';
import type { PlannedChange, GateMode } from '../compare/types.ts';
import type { Tree } from '../layout/tree.ts';
import type { RefGraph } from '../graph/graph.ts';
import type { LinkGraph } from '../layout/linkGraph.ts';
import type { RepoPath } from '../store/store.ts';
import type { Fingerprinter } from './fingerprint.ts';
import type { LintDocument } from './lintDoc.ts';
import type { EngineRun } from './engines/types.ts';

export const RULES_DOC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'rules');

export type Family = 'IN' | 'RF' | 'OA' | 'SC' | 'GR' | 'NM' | 'EX' | 'TR' | 'IS' | 'SP' | 'BD' | 'MG';
export type Stage = 'inventory' | 'parse' | 'layout' | 'graph' | 'assembled' | 'engine' | 'compose' | 'deferred';
export const STAGES: Stage[] = ['inventory', 'parse', 'layout', 'graph', 'assembled', 'engine', 'compose', 'deferred'];

export interface RuleContext {
  tree: Tree;
  graph: RefGraph;
  links: LinkGraph;
  fp: Fingerprinter;
  /** reference date (ISO) */
  asOf: string;
  lintDoc(): LintDocument;
  engine(): Promise<EngineRun | undefined>;
  /** IS-012 base information */
  changedSince?: Record<RepoPath, number>;
  /** files for which a dependency of the current rule reported a blocking finding */
  isBlocked(file: RepoPath): boolean;
  /** report a coverage limit of the current rule (state `unsupported` with the reason) */
  unsupported(reason: string): void;
}

/** A file edit produced by a fix planner. `patch` edits are applied through the AST (same path as `apicli patch`). */
export type FileEdit =
  | { kind: 'patch'; file: RepoPath; ops: JsonPatchOp[] }
  | { kind: 'write'; file: RepoPath; content: string }
  | { kind: 'delete'; file: RepoPath };

export interface FixPlan {
  /** finding fingerprints this plan resolves */
  resolves: string[];
  edits: FileEdit[];
  planned: PlannedChange[];
  /** new public names (reported as breaking for generated clients) */
  newNames?: string[];
  action: 'create' | 'update' | 'rename' | 'move' | 'delete';
}

export interface FixPlanner {
  fixability: 'safe' | 'conditional';
  /** opt-in fixes run only with `fix --only <id>` */
  optIn?: boolean;
  /** gate mode the fix needs */
  gate: GateMode;
  plan(ctx: RuleContext, findings: Finding[]): FixPlan[];
}

export interface RuleDefinition {
  id: string;
  version: number;
  family: Family;
  title: string;
  stage: Stage;
  level: Level;
  configurable: boolean;
  disableable: boolean;
  /** a failure makes the analysis incomplete (exit 6) */
  mandatory?: boolean;
  dependsOn: string[];
  owner?: { suppresses: string[] };
  cacheScope: 'file' | 'closure' | 'document';
  /** document-scoped evaluation */
  evaluate?(ctx: RuleContext): FindingInput[] | Finding[] | Promise<FindingInput[] | Finding[]>;
  /** file-scoped evaluation (cacheable per file content) */
  appliesTo?(file: import('../layout/tree.ts').TreeFile): boolean;
  evaluateFile?(ctx: RuleContext, file: import('../layout/tree.ts').TreeFile): FindingInput[] | Finding[];
  fix?: FixPlanner;
}

export class RegistryError extends Error {}

export class Registry {
  readonly rules = new Map<string, RuleDefinition>();
  constructor(rules: RuleDefinition[], opts: { requireDocs?: boolean; docDir?: string; docExempt?: Set<string> } = {}) {
    const problems: string[] = [];
    for (const r of rules) {
      if (this.rules.has(r.id)) problems.push(`duplicate rule ID ${r.id}`);
      this.rules.set(r.id, r);
      if (!r.evaluate && !r.evaluateFile) problems.push(`rule ${r.id} has no evaluator`);
      if (opts.requireDocs !== false && !opts.docExempt?.has(r.id) && !existsSync(join(opts.docDir ?? RULES_DOC_DIR, `${r.id}.md`))) problems.push(`rule ${r.id} has no document rules/${r.id}.md`);
    }
    for (const r of rules) for (const d of r.dependsOn) if (!this.rules.has(d) && !(STAGES as string[]).includes(d)) problems.push(`rule ${r.id} depends on unknown rule ${d}`);
    const cycle = this.findCycle();
    if (cycle) problems.push(`cyclic dependsOn: ${cycle.join(' -> ')}`);
    if (problems.length) throw new RegistryError(`rule registry is invalid: ${problems.join('; ')}`);
  }
  private findCycle(): string[] | undefined {
    const state = new Map<string, 1 | 2>();
    const stack: string[] = [];
    let found: string[] | undefined;
    const visit = (id: string) => {
      if (found) return;
      state.set(id, 1);
      stack.push(id);
      for (const d of this.rules.get(id)?.dependsOn ?? []) {
        if (!this.rules.has(d)) continue;
        if (state.get(d) === 1) { found = [...stack.slice(stack.indexOf(d)), d]; return; }
        if (!state.has(d)) visit(d);
      }
      stack.pop();
      state.set(id, 2);
    };
    for (const id of [...this.rules.keys()].sort(codePointCompare)) if (!state.has(id)) visit(id);
    return found;
  }
  get(id: string): RuleDefinition | undefined { return this.rules.get(id); }
  all(): RuleDefinition[] { return [...this.rules.values()].sort((a, b) => codePointCompare(a.id, b.id)); }
  byStage(stage: Stage): RuleDefinition[] { return this.all().filter((r) => r.stage === stage); }
  /** Rule selectors: `TR-003`, `NM-*`, `TR`. */
  select(sel: string[] | undefined): Set<string> {
    if (!sel?.length) return new Set(this.rules.keys());
    const out = new Set<string>();
    for (const s of sel) for (const id of this.rules.keys()) {
      if (s === id || (s.endsWith('-*') && id.startsWith(s.slice(0, -1))) || (/^[A-Z]{2}$/.test(s) && id.startsWith(s + '-'))) out.add(id);
    }
    return out;
  }
}
