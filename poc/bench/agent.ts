/**
 * H6 bench agent runs: a task's prose given to `claude -p` in a sandbox repository holding one of the bench trees (the
 * v1.8 E-31 harness: an `aspec` wrapper on PATH, stream-json transcript), then the same grading as the reference runs.
 * Enabled with E45_AGENT=1 / E73_AGENT=1; in this environment `claude -p` has no model endpoint, so the agent cases are
 * pending and only the scripted reference runs execute.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Sandbox, runAgent, metrics } from '../E-31/harness.ts';
import { gradeTrees, treeOf, type Grade } from './grade.ts';
import { fixtureOf, fixtureResolved, type Flow } from './run.ts';
import type { BenchTask } from './tasks.ts';

export interface AgentResult {
  task: string;
  flow: Flow;
  run: number;
  grade: Grade;
  toolCalls: number;
  aspecCommands: number;
  /** `aspec check` runs whose output reported findings */
  findingsHit: number;
  edits: number;
  ms: number;
  timedOut: boolean;
}

function readRepo(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      if (e === '.git' || e === '.aspec' || e === 'node_modules') continue;
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.yaml')) out[relative(dir, p)] = readFileSync(p, 'utf8');
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

/** One agent run of a tree-edit task (E-45) or, with `extraPrompt`, of the migration flow (E-73). */
export async function agentRun(task: BenchTask, flow: Flow, run: number, o: { extraPrompt?: string; label?: string } = {}): Promise<AgentResult> {
  const fx = await fixtureOf(flow);
  const sb = await Sandbox.create(fx.files, { init: false, install: false });
  try {
    const prompt = o.extraPrompt ? `${task.prompt}\n\n${o.extraPrompt}` : task.prompt;
    const r = await runAgent(sb, `${o.label ?? 'E45'}-${task.id}-${flow}-${run}`, prompt);
    const m = metrics(r.transcript);
    const files = readRepo(sb.dir);
    const after = await treeOf(files);
    const grade = await gradeTrees(task, fx.tree, after, await fixtureResolved(flow));
    const checks = r.transcript.toolCalls.filter((c) => c.name === 'Bash' && /aspec\s+check/.test(String(c.input.command ?? '')));
    const findingsHit = checks.filter((c) => /"rule"|\b[A-Z]{2}-\d{3}\b/.test(r.transcript.toolResults.get(c.id) ?? '')).length;
    return { task: task.id, flow, run, grade, toolCalls: r.transcript.toolCalls.length, aspecCommands: m.aspecCommands, findingsHit, edits: r.transcript.edits.length, ms: Math.round(r.ms), timedOut: r.timedOut };
  } finally { sb.cleanup(); }
}

/** Aggregate agent runs: correct rate, wrong-scope rate, means. */
export function summarize(rs: AgentResult[]): { runs: number; correctRate: number; wrongScopeRate: number; meanToolCalls: number; meanMs: number } {
  const n = rs.length || 1;
  return {
    runs: rs.length,
    correctRate: rs.filter((r) => r.grade.correct).length / n,
    wrongScopeRate: rs.filter((r) => r.grade.wrongScope).length / n,
    meanToolCalls: rs.reduce((a, r) => a + r.toolCalls, 0) / n,
    meanMs: rs.reduce((a, r) => a + r.ms, 0) / n,
  };
}
