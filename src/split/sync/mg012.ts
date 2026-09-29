/**
 * MG-012 sync-record divergence (HLD §3.3 "Branches that synced different upstream versions", §6.8; P-15; M-65).
 * Track D3.
 *
 * During a merge, compares the sync records of both parents. Different base references are MG-012: the conflict record
 * lists both inputs' origins and `info.version` values (read from each parent's root `openapi.yaml`), and the fix names
 * the input explicitly (P-15): keep one record, then run `split --sync <the other input>`. Records with the same base
 * that differ in other fields keep either side; review then marks the upstream section `unverified`.
 * `apicli merge` (Track B's `runMerge`) is expected to call this; it is exposed as a function in the POC.
 */
import { parse as parseYamlText } from 'yaml';
import { codePointCompare, isPlainObject, sha256 } from '../../util/canon.ts';
import { git } from '../../vcs/git.ts';
import { makeFinding, type Finding } from '../../report/types.ts';
import type { SyncRecord } from '../syncRecord.ts';

export interface Mg012Side { rev: string; origin?: string; infoVersion?: string; base?: { path: string; sha256: string }; digest: string }

export interface Mg012Conflict {
  id: string;
  rule: 'MG-012';
  file: string;
  identityPath: '/base';
  validTakes: ['current', 'incoming'];
  current: Mg012Side;
  incoming: Mg012Side;
  choices: { take: 'current' | 'incoming'; command: string; then: string }[];
}

export interface Mg012Result { conflicts: Mg012Conflict[]; sameBase: { file: string; differs: string[] }[]; findings: Finding[] }

async function show(cwd: string, rev: string, p: string): Promise<string | undefined> {
  const r = await git(cwd, ['show', `${rev}:${p}`], { allowFail: true });
  return r.code === 0 ? r.stdout : undefined;
}

export async function detectSyncRecordDivergence(cwd: string, o: { root?: string; current?: string; incoming?: string } = {}): Promise<Mg012Result> {
  const out: Mg012Result = { conflicts: [], sameBase: [], findings: [] };
  const root = (o.root ?? 'api').replace(/\/$/, '');
  const cur = o.current ?? 'HEAD';
  const inc = o.incoming ?? 'MERGE_HEAD';
  const curSha = (await git(cwd, ['rev-parse', cur], { allowFail: true })).stdout.trim();
  const incSha = (await git(cwd, ['rev-parse', inc], { allowFail: true })).stdout.trim();
  if (!curSha || !incSha) return out;
  const ls = async (rev: string) => (await git(cwd, ['ls-tree', '-r', '--name-only', rev, '--', `${root}/upstream/`], { allowFail: true })).stdout.split('\n').filter((p) => /\.sync\.json$/.test(p));
  const files = [...new Set([...(await ls(curSha)), ...(await ls(incSha))])].sort(codePointCompare);
  const version = async (rev: string) => {
    const t = await show(cwd, rev, `${root}/openapi.yaml`);
    try { const v = t ? parseYamlText(t) : undefined; return isPlainObject(v) && isPlainObject(v.info) && v.info.version !== undefined ? String(v.info.version) : undefined; } catch { return undefined; }
  };
  for (const f of files) {
    const a = await show(cwd, curSha, f), b = await show(cwd, incSha, f);
    if (!a || !b || a === b) continue;
    let ra: SyncRecord, rb: SyncRecord;
    try { ra = JSON.parse(a) as SyncRecord; rb = JSON.parse(b) as SyncRecord; } catch { continue; }
    const side = async (rev: string, r: SyncRecord): Promise<Mg012Side> => ({ rev, ...(r.input.origin ? { origin: r.input.origin } : {}), ...((await version(rev)) !== undefined ? { infoVersion: (await version(rev))! } : {}), ...(r.base ? { base: r.base } : {}), digest: r.input.digest });
    if ((ra.base?.sha256 ?? null) !== (rb.base?.sha256 ?? null)) {
      const current = await side(curSha, ra), incoming = await side(incSha, rb);
      const c: Mg012Conflict = {
        id: sha256(`MG-012\0${f}\0/base`).slice(0, 12), rule: 'MG-012', file: f, identityPath: '/base', validTakes: ['current', 'incoming'], current, incoming,
        choices: [
          { take: 'current', command: `git checkout --ours -- ${f}`, then: `apicli split --sync ${incoming.origin ?? '<incoming input>'}` },
          { take: 'incoming', command: `git checkout --theirs -- ${f}`, then: `apicli split --sync ${current.origin ?? '<current input>'}` },
        ],
      };
      out.conflicts.push(c);
      out.findings.push(makeFinding({
        rule: 'MG-012', level: 'E', file: f, identityPath: '/base', template: 'sync-record-divergence',
        text: `The merged branches synced different upstream inputs: current ${current.origin ?? '?'} (info.version ${current.infoVersion ?? '?'}), incoming ${incoming.origin ?? '?'} (info.version ${incoming.infoVersion ?? '?'}). Keep one record, then run split --sync with the other input before committing the merge.`,
        actual: { current, incoming }, fixability: 'manual', action: 'Keep either record, then re-sync with the other input.',
        choices: c.choices.map((x) => ({ label: `keep ${x.take} record, then ${x.then}`, command: `${x.command} && ${x.then}` })),
      }));
    } else {
      const differs = (['input', 'splitProfile', 'apicliVersion', 'postSyncTreeDigest', 'lastUpstreamChange'] as const).filter((k) => JSON.stringify(ra[k]) !== JSON.stringify(rb[k]));
      out.sameBase.push({ file: f, differs });
    }
  }
  return out;
}
