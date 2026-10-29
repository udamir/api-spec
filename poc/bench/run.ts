/**
 * H6 bench runner: scripted reference runs of the bench tasks on the entity tree and the copy twin, and the agent run
 * wrapper (`claude -p` through the v1.8 E-31 harness) with the same grading.
 */
import { benchCopyFixture, benchEntityFixture, type BenchFixture } from './fixture.ts';
import { Editor } from './editor.ts';
import { gradeTrees, treeOf, type Grade } from './grade.ts';
import type { BenchTask, Resolved } from './tasks.ts';
import { resolvedEndpoints } from '../../src/entity/resolve.ts';

export type Flow = 'entity' | 'copy';

export interface RunMetrics {
  task: string;
  flow: Flow;
  /** edit steps (files written, created or removed) */
  steps: number;
  filesTouched: number;
  /** commands a scripted run issues besides edits: check and review */
  commands: number;
  ms: number;
  grade: Grade;
  files: Record<string, string>;
}

const resolvedCache = new Map<Flow, Promise<Resolved>>();
export async function fixtureOf(flow: Flow): Promise<BenchFixture> { return flow === 'entity' ? benchEntityFixture() : benchCopyFixture(); }
export async function fixtureResolved(flow: Flow): Promise<Resolved> {
  let p = resolvedCache.get(flow);
  if (!p) { p = fixtureOf(flow).then((f) => resolvedEndpoints(f.tree)); resolvedCache.set(flow, p); }
  return p;
}

/** Run a task's scripted reference solution on one flow and grade it. */
export async function referenceRun(task: BenchTask, flow: Flow): Promise<RunMetrics> {
  const fx = await fixtureOf(flow);
  const ed = new Editor(fx.files);
  const t0 = performance.now();
  if (flow === 'entity') task.entity(ed); else task.copy(ed);
  const after = await treeOf(ed.files);
  const grade = await gradeTrees(task, fx.tree, after, await fixtureResolved(flow));
  return { task: task.id, flow, steps: ed.steps, filesTouched: ed.touched.size, commands: 2, ms: Math.round(performance.now() - t0), grade, files: ed.files };
}
