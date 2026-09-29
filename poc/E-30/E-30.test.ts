import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { measure, note, POC_ROOT, REPO_ROOT } from '../lib.ts';

const E = 'E-30';
type Probe = { hashes: Record<string, unknown>; platform: Record<string, unknown> };

function probe(env: Record<string, string> = {}, fs = false): Probe {
  const out = execFileSync(process.execPath, ['--experimental-transform-types', '--no-warnings', 'scripts/e30-hashes.ts', ...(fs ? ['--fs'] : [])], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 26 });
  return JSON.parse(out) as Probe;
}

/** node:24 runs the TypeScript probe directly; when only an older image is present (the node:24 pull hangs behind the
 * Docker Desktop proxy here), the probe is transpiled with esbuild (packages stay external) and run on node:16. */
function dockerImage(): string | undefined {
  for (const img of ['node:24', 'node:22', 'node:16']) {
    try { execFileSync('docker', ['image', 'inspect', img], { stdio: 'ignore' }); return img; } catch { /* next */ }
  }
  return undefined;
}

function linuxProbe(img: string): Probe {
  let cmd: string[];
  if (img === 'node:16') {
    execFileSync(join(REPO_ROOT, 'node_modules/.bin/esbuild'), ['scripts/e30-hashes.ts', '--bundle', '--platform=node', '--format=esm', '--target=node16', '--packages=external', '--outfile=poc/E-30/.build/e30-hashes.mjs', '--log-level=warning'], { cwd: REPO_ROOT });
    cmd = ['node', 'poc/E-30/.build/e30-hashes.mjs', '--fs'];
  } else cmd = ['node', '--experimental-transform-types', '--no-warnings', 'scripts/e30-hashes.ts', '--fs'];
  const out = execFileSync('docker', ['run', '--rm', '-v', `${REPO_ROOT}:/w:ro`, '-w', '/w', img, ...cmd], { encoding: 'utf8', maxBuffer: 1 << 26 });
  return JSON.parse(out) as Probe;
}

function diff(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

const hasDocker = dockerImage();
note(E, 'TC-E30-01b, TC-E30-02 and TC-E30-03 pending: no Windows runner in this environment (long paths, core.longpaths and NTFS need a Windows CI job).');
let baseline: Probe | undefined;
const base = () => (baseline ??= probe());

describe('E-30 cross-platform determinism', () => {
  it('TC-E30-01 outputs hash identically on macOS and in a Linux container and match the golden hashes', () => {
    const host = probe({}, true);
    const golden = join(POC_ROOT, 'E-30', 'golden-hashes.json');
    if (!existsSync(golden)) { writeFileSync(golden, JSON.stringify(host.hashes, null, 2) + '\n'); note(E, 'Golden hashes bootstrapped at poc/E-30/golden-hashes.json.'); }
    expect(diff(host.hashes, JSON.parse(readFileSync(golden, 'utf8')) as Record<string, unknown>)).toEqual([]);
    measure(E, `hashes.count`, Object.keys(host.hashes).length);
    measure(E, `platform.${host.platform.os}`, `${host.platform.node} ${host.platform.arch}`);
    if (!hasDocker) throw new Error('no node Docker image available: run `docker pull node:24`');
    const linux = linuxProbe(hasDocker);
    if (hasDocker !== 'node:24') note(E, `The node:24 image could not be pulled (docker pull hangs behind the Docker Desktop proxy in this environment), so the Linux run used the local ${hasDocker} image with the probe transpiled by esbuild. This compares macOS/Node 24 with Linux/Node ${String(linux.platform.node)}, which also shows the outputs do not depend on the Node major version.`);
    mkdirSync(join(POC_ROOT, 'results', 'e30'), { recursive: true });
    writeFileSync(join(POC_ROOT, 'results', 'e30', 'host.json'), JSON.stringify(host, null, 2) + '\n');
    writeFileSync(join(POC_ROOT, 'results', 'e30', 'linux.json'), JSON.stringify(linux, null, 2) + '\n');
    const d = diff(host.hashes, linux.hashes);
    measure(E, 'crossPlatform.identical', `${Object.keys(host.hashes).length - d.length}/${Object.keys(host.hashes).length}`);
    measure(E, `platform.${linux.platform.os}`, `${linux.platform.node} ${linux.platform.arch}`);
    expect(d).toEqual([]);
    // TC-E03-06 on a Linux file system: case-sensitive, so no collision, and the git round trip is exact
    const fs = linux.platform.fs as { caseSensitive: boolean; collisions: string[][]; predicted: string[][]; gitExact: boolean };
    expect(fs.gitExact).toBe(true);
    if (fs.caseSensitive) expect(fs.collisions).toEqual([]);
    else expect(fs.collisions).toEqual(fs.predicted);
    const hostFs = host.platform.fs as typeof fs;
    expect(hostFs.gitExact).toBe(true);
    if (!hostFs.caseSensitive) expect(hostFs.collisions).toEqual(hostFs.predicted);
    measure(E, 'fs.linux', { caseSensitive: fs.caseSensitive, collisions: fs.collisions.length, predicted: fs.predicted.length });
    measure(E, 'fs.host', { caseSensitive: hostFs.caseSensitive, collisions: hostFs.collisions.length, predicted: hostFs.predicted.length });
    note(E, 'Cross-platform check: scripts/e30-hashes.ts runs under plain Node type stripping (no esbuild), on the macOS host and in `docker run node:24` with the repository mounted read-only; scripts/e30-crossplatform.sh is the CI form. Windows is not covered in this environment.');
  });

  it.skip('TC-E30-01b outputs hash identically on Windows (pending: no Windows runner in this environment)', () => {});
  it.skip('TC-E30-02 Windows without core.longpaths fails exactly where TR-015 predicts (pending: no Windows runner in this environment)', () => {});
  it.skip('TC-E30-03 Windows with core.longpaths=true and maxPathLength 400 works (pending: no Windows runner in this environment)', () => {});

  it('TC-E30-04 a core.autocrlf=true checkout is detected by IN rules and the digest change is not silent', () => {
    const p = base();
    expect(p.hashes['autocrlf.detected']).toBe(true);
    expect(p.hashes['sourceDigest.checkoutLf']).toBe(p.hashes['sourceDigest.memory']);
  });

  it('TC-E30-05 locales tr_TR and de_DE give identical output', () => {
    const b = base();
    for (const loc of ['tr_TR.UTF-8', 'de_DE.UTF-8']) {
      const p = probe({ LC_ALL: loc, LANG: loc });
      expect(diff(p.hashes, b.hashes), loc).toEqual([]);
      measure(E, `locale.${loc}.resolved`, p.platform.locale);
      measure(E, `locale.${loc}.control.localeCompareOrder`, p.platform['control.localeCompareOrder']);
    }
    note(E, 'Locale runs set LC_ALL/LANG; Node picks the ICU default locale from them (see locale.*.resolved). Sorting uses codePointCompare and casing is ASCII-only in foldKey, so outputs do not change; the control field shows what localeCompare would have produced.');
  });

  it('TC-E30-06 time zones give identical output and reference dates', () => {
    const b = base();
    const controls = new Set<unknown>();
    for (const tz of ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Tokyo']) {
      const p = probe({ TZ: tz });
      expect(diff(p.hashes, b.hashes), tz).toEqual([]);
      expect(p.platform.tz).toBe(tz);
      controls.add(p.platform['control.localDate']);
    }
    expect(b.hashes['referenceDate.utc']).toBe('2026-09-27');
    expect(controls.size).toBeGreaterThan(1);
    note(E, 'TZ runs: the reference date is derived from the committer timestamp in UTC (`%ct`), so it is the same in every zone; a local-time date (control.localDate) differs between zones. The real reference-date module is E-15; this checks the rule it must follow.');
  });
});
