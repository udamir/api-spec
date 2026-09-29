/**
 * Git merge driver entry `apicli-merge-file [--inner] <O> <A> <B> <L> <P> [<S> <X> <Y>]` (DD §6.14.1).
 * Imports only yaml, oas, normalize, the merge engine, the merge state and a minimal git-directory reader.
 * Always exits 0 (clean) or 1 (conflicts), as git requires.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { mergeFile, conflictId } from './engine.ts';
import { fileKindFromPath } from './kind.ts';
import { loadState, saveState } from './state.ts';
import { detectOperation, findGitDir } from '../vcs/opstate.ts';
import { git } from '../vcs/git.ts';
import type { Conflict } from './types.ts';

export interface DriverArgs { inner: boolean; O: string; A: string; B: string; L: number; P: string; S?: string; X?: string; Y?: string }

export function parseDriverArgs(argv: string[]): DriverArgs {
  const inner = argv[0] === '--inner';
  const a = inner ? argv.slice(1) : argv;
  if (a.length < 3) throw new Error('usage: apicli-merge-file [--inner] <O> <A> <B> [<L>] [<P>] [<S> <X> <Y>]');
  return { inner, O: a[0]!, A: a[1]!, B: a[2]!, L: Number(a[3] ?? 7) || 7, P: a[4] ?? a[1]!, ...(a[5] !== undefined ? { S: a[5] } : {}), ...(a[6] !== undefined ? { X: a[6] } : {}), ...(a[7] !== undefined ? { Y: a[7] } : {}) };
}

export async function runDriver(argv: string[], env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): Promise<number> {
  const t0 = performance.now();
  const args = parseDriverArgs(argv);
  const timings: Record<string, number> = { startup: t0 };
  const gitDir = findGitDir(cwd, env);
  const op = gitDir ? detectOperation(gitDir, env, { ...(args.S !== undefined ? { S: args.S } : {}), ...(args.X !== undefined ? { X: args.X } : {}), ...(args.Y !== undefined ? { Y: args.Y } : {}) }) : undefined;
  const curPos = args.inner ? 'A' : (op?.currentPosition ?? 'A');
  const read = (p: string) => readFileSync(p, 'utf8');
  const tr = performance.now();
  const O = read(args.O);
  const A = read(args.A);
  const Bt = read(args.B);
  timings.read = performance.now() - tr;
  const current = curPos === 'A' ? A : Bt;
  const incoming = curPos === 'A' ? Bt : A;
  const kind = fileKindFromPath(args.P);
  const res = mergeFile(O, current, incoming, kind, { inner: args.inner, file: args.P, markerSize: args.L, timings });
  let text = res.text;
  let exit = res.clean ? 0 : 1;
  if (res.fallback && !args.inner) {
    // MG-009: git's own text merge, in role order (current, base, incoming)
    const curFile = curPos === 'A' ? args.A : args.B;
    const incFile = curPos === 'A' ? args.B : args.A;
    const r = await git(cwd, ['merge-file', '-p', '--diff3', `--marker-size=${args.L}`, '-L', 'current', '-L', 'base', '-L', 'incoming', curFile, args.O, incFile], { allowFail: true });
    text = r.stdout;
    exit = r.code === 0 ? 0 : 1;
  }
  const tw = performance.now();
  writeFileSync(args.A, text);
  timings.write = performance.now() - tw;
  if (!args.inner && gitDir && op) {
    const ts = performance.now();
    const { state } = loadState(gitDir, op.key, op.labels);
    const conflicts: Conflict[] = res.fallback && exit === 1
      ? [{ kind: 'conflict', rule: 'MG-009', file: args.P, identityPath: '', id: conflictId('MG-009', args.P, ''), validTakes: [], classification: { current: 'unclassified', incoming: 'unclassified' }, state: 'open', detail: 'text-fallback' }]
      : res.conflicts;
    state.files[args.P] = { events: res.events, conflicts: conflicts.map((c) => c.id), ...(res.fallback ? { fallback: true } : {}) };
    for (const c of conflicts) state.conflicts[c.id] = c;
    saveState(gitDir, state, { fsync: false });
    timings.state = performance.now() - ts;
  }
  timings.total = performance.now();
  if (env.APICLI_DRIVER_TIMINGS) {
    appendFileSync(env.APICLI_DRIVER_TIMINGS, JSON.stringify({ path: args.P, inner: args.inner, lines: current.split('\n').length, exit, ...timings }) + '\n');
  }
  return exit;
}
