/** `apicli git doctor` (HLD §6.6): checks config, wrapper paths, .gitattributes, and runs the driver once. */
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { git, gitPath } from './git.ts';
import { DRIVER_NAME, INNER_DRIVER_NAME, gitattributesLines } from './install.ts';

export interface DoctorCheck { name: string; ok: boolean; detail: string }
export interface DoctorResult { ok: boolean; checks: DoctorCheck[] }

export function wrapperPaths(script: string): { node?: string; driver?: string } {
  const get = (name: string) => {
    const m = new RegExp(`^${name}='((?:[^']|'\\\\'')*)'$`, 'm').exec(script);
    return m ? m[1]!.replace(/'\\''/g, "'") : undefined;
  };
  const node = get('NODE');
  const driver = get('DRIVER');
  return { ...(node ? { node } : {}), ...(driver ? { driver } : {}) };
}

const FIXTURE = {
  base: 'type: object\nproperties:\n  a:\n    type: string\n',
  current: 'type: object\nproperties:\n  a:\n    type: string\n  b:\n    type: string\n',
  incoming: 'type: object\nproperties:\n  a:\n    type: string\n  c:\n    type: string\n',
  expected: 'type: object\nproperties:\n  a:\n    type: string\n  b:\n    type: string\n  c:\n    type: string\n',
};

function runSh(args: string[], cwd: string): Promise<number> {
  return new Promise((res) => {
    execFile('sh', args, { cwd, env: { ...process.env, GIT_DIR: join(cwd, '.no-git') } }, (err) => res(err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0));
  });
}

export async function gitDoctor(cwd: string, opts: { root?: string; style?: 'folders' | 'paths'; pathsDir?: string } = {}): Promise<DoctorResult> {
  const checks: DoctorCheck[] = [];
  const cfg = async (k: string) => { const r = await git(cwd, ['config', '--get', k], { allowFail: true }); return r.code === 0 ? r.stdout.trim() : undefined; };
  const drv = await cfg(`merge.${DRIVER_NAME}.driver`);
  checks.push({ name: 'config.driver', ok: !!drv, detail: drv ?? `merge.${DRIVER_NAME}.driver is not set (run apicli git install)` });
  const rec = await cfg(`merge.${DRIVER_NAME}.recursive`);
  checks.push({ name: 'config.recursive', ok: rec === INNER_DRIVER_NAME, detail: rec ?? 'not set' });
  const inner = await cfg(`merge.${INNER_DRIVER_NAME}.driver`);
  checks.push({ name: 'config.inner', ok: !!inner && inner.includes('--inner'), detail: inner ?? 'not set' });
  const dr = await cfg('merge.directoryRenames');
  checks.push({ name: 'config.directoryRenames', ok: dr === 'true', detail: dr ?? 'not set' });
  const wrapper = join(await gitPath(cwd, 'apispectree'), 'driver.sh');
  const hasWrapper = existsSync(wrapper);
  checks.push({ name: 'wrapper', ok: hasWrapper, detail: hasWrapper ? wrapper : `missing ${wrapper}` });
  let pathsOk = false;
  if (hasWrapper) {
    const p = wrapperPaths(readFileSync(wrapper, 'utf8'));
    let nodeOk = false;
    try { accessSync(p.node ?? '', constants.X_OK); nodeOk = true; } catch { /* stale */ }
    checks.push({ name: 'wrapper.node', ok: nodeOk, detail: nodeOk ? p.node! : `stale node path: ${p.node} (re-run apicli git install)` });
    const driverOk = !!p.driver && existsSync(p.driver);
    checks.push({ name: 'wrapper.driver', ok: driverOk, detail: driverOk ? p.driver! : `stale driver path: ${p.driver} (re-run apicli git install)` });
    pathsOk = nodeOk && driverOk;
  }
  // .gitattributes
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'])).stdout.trim();
  const ga = existsSync(join(top, '.gitattributes')) ? readFileSync(join(top, '.gitattributes'), 'utf8').split('\n').map((l) => l.trim()) : [];
  const missing = gitattributesLines(opts.root, opts.style, undefined, opts.pathsDir).filter((l) => !ga.includes(l));
  checks.push({ name: 'gitattributes', ok: missing.length === 0, detail: missing.length ? `missing lines: ${missing.join(' | ')}` : 'ok' });
  // run the driver once on a built-in fixture, outside any repository
  if (hasWrapper && pathsOk) {
    const d = mkdtempSync(join(tmpdir(), 'apicli-doctor-'));
    try {
      writeFileSync(join(d, 'O'), FIXTURE.base);
      writeFileSync(join(d, 'A'), FIXTURE.current);
      writeFileSync(join(d, 'B'), FIXTURE.incoming);
      const code = await runSh([wrapper, 'O', 'A', 'B', '7', 'api/shared/types/DoctorProbe.yaml'], d);
      const out = readFileSync(join(d, 'A'), 'utf8');
      const ok = code === 0 && out === FIXTURE.expected;
      checks.push({ name: 'driver.run', ok, detail: ok ? 'semantic merge of the built-in fixture is clean' : `exit ${code}; unexpected result` });
    } finally { rmSync(d, { recursive: true, force: true }); }
  } else checks.push({ name: 'driver.run', ok: false, detail: 'skipped: wrapper or its paths are not usable' });
  return { ok: checks.every((c) => c.ok), checks };
}
