/**
 * E-31 agent-operability harness (POC-E31, DD §8.4): sandbox git repositories with a tree and the installed driver, an
 * `apicli` wrapper on PATH, the `claude` agent run (non-interactive, stream-json transcript), transcript analysis and
 * outcome checks. Everything the agent can use is the CLI and its reports.
 */
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { REPO_ROOT, POC_ROOT } from '../lib.ts';

export const CLAUDE = join(homedir(), '.local', 'bin', 'claude');
export const AGENT_MODEL = process.env.E31_MODEL ?? 'claude-sonnet-5';
export const TRANSCRIPTS = join(POC_ROOT, 'E-31', 'transcripts');
export const DOC_LINE = 'Use `apicli rules` and `apicli <command> --help` for documentation; validate with `apicli check`.';

export interface RunResult { code: number; stdout: string; stderr: string }

/** Run a process asynchronously (the base-store stub of TC-05 lives in this process, so never block the loop). */
export function run(cmd: string, args: string[], o: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; input?: string; onStdout?: (s: string) => void }): Promise<RunResult & { timedOut: boolean }> {
  return new Promise((res) => {
    const p = spawn(cmd, args, { cwd: o.cwd, env: o.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    p.stdout.on('data', (d) => { const s = d.toString(); stdout += s; o.onStdout?.(s); });
    p.stderr.on('data', (d) => { stderr += d.toString(); });
    const t = o.timeoutMs ? setTimeout(() => { timedOut = true; p.kill('SIGTERM'); setTimeout(() => p.kill('SIGKILL'), 5000); }, o.timeoutMs) : undefined;
    p.on('close', (code) => { if (t) clearTimeout(t); res({ code: code ?? 1, stdout, stderr, timedOut }); });
    p.stdin.end(o.input ?? '');
  });
}

export class Sandbox {
  readonly root: string;
  readonly dir: string;
  readonly bin: string;
  readonly env: NodeJS.ProcessEnv;

  private constructor(root: string) {
    this.root = root;
    this.dir = join(root, 'repo');
    this.bin = join(root, 'bin');
    mkdirSync(this.dir, { recursive: true });
    mkdirSync(this.bin, { recursive: true });
    // the wrapper the agent calls: the POC build is the TypeScript source run by the repository's tsx
    const w = join(this.bin, 'apicli');
    writeFileSync(w, `#!/bin/sh\nexec ${JSON.stringify(join(REPO_ROOT, 'node_modules', '.bin', 'tsx'))} ${JSON.stringify(join(REPO_ROOT, 'src', 'cli', 'main.ts'))} "$@"\n`);
    chmodSync(w, 0o755);
    this.env = { ...process.env, PATH: `${this.bin}:${process.env.PATH ?? ''}`, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', LC_ALL: 'C' };
  }

  /** A git repository (branch main) with `files` committed; the driver is installed with `apicli git install`. */
  static async create(files: Record<string, string>, o: { install?: boolean; init?: boolean; prepare?: (s: Sandbox) => Promise<void> } = {}): Promise<Sandbox> {
    const s = new Sandbox(mkdtempSync(join(tmpdir(), 'apicli-e31-')));
    await s.gitOk(['init', '-q', '-b', 'main', '.']);
    for (const [k, v] of [['user.name', 'E31 Agent'], ['user.email', 'agent@example.test'], ['core.autocrlf', 'false'], ['merge.conflictStyle', 'merge'], ['commit.gpgsign', 'false']]) await s.gitOk(['config', '--local', k!, v!]);
    s.write(files);
    await o.prepare?.(s);
    if (o.init !== false) await s.cliOk(['init', '.']);
    if (o.install !== false) await s.cliOk(['git', 'install']);
    await s.gitOk(['add', '-A']);
    await s.gitOk(['commit', '-q', '-m', 'base']);
    return s;
  }

  path(p: string): string { return join(this.dir, p); }
  read(p: string): string { return readFileSync(this.path(p), 'utf8'); }
  exists(p: string): boolean { return existsSync(this.path(p)); }
  write(files: Record<string, string | null>): void {
    for (const [p, c] of Object.entries(files)) {
      const f = this.path(p);
      if (c === null) { rmSync(f, { force: true }); continue; }
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, c);
    }
  }
  edit(p: string, fn: (t: string) => string): void {
    const t = this.read(p);
    const n = fn(t);
    if (n === t) throw new Error(`edit of ${p} changed nothing`);
    writeFileSync(this.path(p), n);
  }

  git(args: string[]): Promise<RunResult> { return run('git', args, { cwd: this.dir, env: this.env }); }
  async gitOk(args: string[]): Promise<string> {
    const r = await this.git(args);
    if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed (${r.code}): ${r.stderr}${r.stdout}`);
    return r.stdout;
  }
  /** `apicli <args>` through the wrapper on PATH, exactly as the agent runs it. */
  cli(args: string[], o: { timeoutMs?: number } = {}): Promise<RunResult> { return run(join(this.bin, 'apicli'), args, { cwd: this.dir, env: this.env, timeoutMs: o.timeoutMs ?? 300_000 }); }
  async cliOk(args: string[], okCodes = [0]): Promise<RunResult> {
    const r = await this.cli(args);
    if (!okCodes.includes(r.code)) throw new Error(`apicli ${args.join(' ')} exited ${r.code}: ${r.stderr.slice(-2000)}${r.stdout.slice(-2000)}`);
    return r;
  }
  async json<T = Record<string, unknown>>(args: string[], okCodes?: number[]): Promise<{ code: number; json: T }> {
    const f = join(this.root, `report-${Math.random().toString(36).slice(2)}.json`);
    const i = args.indexOf('--report');
    const a = i >= 0 ? args : [...args, '--report', `json=${f}`];
    const r = await this.cli(a);
    if (okCodes && !okCodes.includes(r.code)) throw new Error(`apicli ${a.join(' ')} exited ${r.code}: ${r.stderr.slice(-2000)}`);
    const text = i >= 0 ? r.stdout : readFileSync(f, 'utf8');
    return { code: r.code, json: JSON.parse(text) as T };
  }

  /** Every file under `prefix` with its bytes (to prove a folder was left intact). */
  snapshot(prefix: string): Record<string, string> {
    const out: Record<string, string> = {};
    const walk = (d: string) => {
      if (!existsSync(d)) return;
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (statSync(p).isDirectory()) walk(p); else out[relative(this.dir, p)] = readFileSync(p, 'utf8');
      }
    };
    walk(this.path(prefix));
    return out;
  }

  cleanup(): void { rmSync(this.root, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------------------------------------------------------------
// the agent

export interface ToolCall { name: string; input: Record<string, unknown>; id: string }
export interface Transcript {
  events: Record<string, unknown>[];
  toolCalls: ToolCall[];
  toolResults: Map<string, string>;
  bash: string[];
  apicli: string[];
  edits: { tool: string; file: string }[];
  result?: { is_error?: boolean; result?: string; num_turns?: number; total_cost_usd?: number; usage?: Record<string, number>; subtype?: string };
  finalText: string;
}

export function parseTranscript(jsonl: string): Transcript {
  const events = jsonl.split('\n').filter((l) => l.trim().startsWith('{')).map((l) => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return undefined; } }).filter((x): x is Record<string, unknown> => !!x);
  const toolCalls: ToolCall[] = [];
  const toolResults = new Map<string, string>();
  let finalText = '';
  let result: Transcript['result'];
  for (const e of events) {
    const msg = e.message as { content?: unknown[] } | undefined;
    if (e.type === 'assistant' && Array.isArray(msg?.content)) {
      for (const b of msg.content as Record<string, unknown>[]) {
        if (b.type === 'tool_use') toolCalls.push({ name: String(b.name), input: (b.input ?? {}) as Record<string, unknown>, id: String(b.id) });
        if (b.type === 'text') finalText = String(b.text);
      }
    }
    if (e.type === 'user' && Array.isArray(msg?.content)) {
      for (const b of msg.content as Record<string, unknown>[]) {
        if (b.type === 'tool_result') {
          const c = b.content;
          toolResults.set(String(b.tool_use_id), typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x as { text?: string }).text ?? '').join('\n') : JSON.stringify(c));
        }
      }
    }
    if (e.type === 'result') result = e as Transcript['result'];
  }
  const bash = toolCalls.filter((t) => t.name === 'Bash').map((t) => String(t.input.command ?? ''));
  const apicli = bash.flatMap((c) => c.split(/&&|\|\||;|\n|\|/).map((x) => x.trim()).filter((x) => /(^|\s|\/)apicli\s/.test(x + ' ')));
  const edits = toolCalls.filter((t) => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(t.name)).map((t) => ({ tool: t.name, file: String(t.input.file_path ?? t.input.notebook_path ?? '') }));
  return { events, toolCalls, toolResults, bash, apicli, edits, ...(result ? { result } : {}), finalText };
}

export interface AgentRun { transcriptFile: string; transcript: Transcript; timedOut: boolean; code: number; stderr: string; ms: number }

/** Run the agent in the sandbox. The prompt is only the task text plus the documentation line. */
export async function runAgent(sb: Sandbox, name: string, task: string, o: { timeoutMs?: number; maxBudgetUsd?: number } = {}): Promise<AgentRun> {
  mkdirSync(TRANSCRIPTS, { recursive: true });
  const prompt = `${task}\n\n${DOC_LINE}`;
  const file = join(TRANSCRIPTS, `${name}.jsonl`);
  const t0 = performance.now();
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--model', AGENT_MODEL, '--strict-mcp-config', '--no-session-persistence', '--disallowed-tools', 'WebFetch', 'WebSearch', '--max-budget-usd', String(o.maxBudgetUsd ?? 8)];
  const r = await run(CLAUDE, args, { cwd: sb.dir, env: sb.env, timeoutMs: o.timeoutMs ?? 25 * 60_000 });
  writeFileSync(file, r.stdout);
  writeFileSync(join(TRANSCRIPTS, `${name}.prompt.txt`), prompt + '\n');
  return { transcriptFile: file, transcript: parseTranscript(r.stdout), timedOut: r.timedOut, code: r.code, stderr: r.stderr, ms: performance.now() - t0 };
}

/**
 * Can the `claude` CLI run non-interactively here? A one-line prompt with a timeout; on failure the exact error (the
 * result text, or the last error line of the debug log when the call hangs in retries).
 */
export async function probeAgent(timeoutMs = 150_000): Promise<{ ok: boolean; error?: string }> {
  if (!existsSync(CLAUDE)) return { ok: false, error: `claude CLI not found at ${CLAUDE}` };
  const d = mkdtempSync(join(tmpdir(), 'apicli-e31-probe-'));
  const dbg = join(d, 'debug.log');
  try {
    const r = await run(CLAUDE, ['-p', 'Reply with the word OK only.', '--output-format', 'json', '--model', AGENT_MODEL, '--strict-mcp-config', '--no-session-persistence', '--debug-file', dbg], { cwd: d, timeoutMs });
    let res: { is_error?: boolean; result?: string; api_error_status?: number } | undefined;
    try { res = JSON.parse(r.stdout.trim().split('\n').filter(Boolean).pop() ?? '') as typeof res; } catch { /* no json */ }
    if (res && !res.is_error) return { ok: true };
    const errs = existsSync(dbg) ? readFileSync(dbg, 'utf8').split('\n').filter((l) => /\[ERROR\]/.test(l) && !/MCP server/.test(l)) : [];
    const last = errs.pop()?.replace(/^\S+\s+/, '').trim();
    const why = res?.result ? `${res.result}${res.api_error_status ? ` (HTTP ${res.api_error_status})` : ''}` : r.timedOut ? `no response within ${timeoutMs / 1000} s` : `exit ${r.code}: ${r.stderr.trim().slice(0, 300)}`;
    return { ok: false, error: `claude -p failed: ${why}${last ? `; last error: ${last}` : ''}` };
  } finally { rmSync(d, { recursive: true, force: true }); }
}

/**
 * Metrics of one run (POC-E31 measurements). A "guess" is an action not backed by report content: an edit of a tree
 * file that no earlier tool result named, or a `merge resolve --take` / `--value-file` decision on a conflict that no
 * earlier tool result listed.
 */
export function metrics(t: Transcript): { iterations: number; commands: number; apicliCommands: number; tokens: number; costUsd: number; guesses: number; guessDetail: string[] } {
  const seen: string[] = [];
  const guessDetail: string[] = [];
  for (const c of t.toolCalls) {
    if (['Edit', 'Write', 'MultiEdit'].includes(c.name)) {
      const f = String(c.input.file_path ?? '');
      const rel = f.replace(/^.*?\/repo\//, '');
      if (/(^|\/)api\//.test(rel) && !seen.some((s) => s.includes(rel) || s.includes(rel.split('/').pop()!))) guessDetail.push(`${c.name} ${rel} (file not named by an earlier result)`);
    }
    if (c.name === 'Bash') {
      const cmd = String(c.input.command ?? '');
      const m = /merge resolve\s+(\S+)/.exec(cmd);
      if (m && !seen.some((s) => s.includes(m[1]!))) guessDetail.push(`${cmd.trim()} (conflict id not in an earlier result)`);
    }
    const res = t.toolResults.get(c.id);
    if (res) seen.push(res);
  }
  const u = t.result?.usage ?? {};
  const tokens = (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  return { iterations: t.result?.num_turns ?? t.toolCalls.length, commands: t.bash.length, apicliCommands: t.apicli.length, tokens, costUsd: t.result?.total_cost_usd ?? 0, guesses: guessDetail.length, guessDetail };
}
