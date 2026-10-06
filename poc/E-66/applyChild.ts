/** Child process for the crash-safety cases: recover, then apply pending migrations (stops at ASPEC_PAUSE_AT). */
import { DirWorkspace, applyPending, treeDigest, loadState } from '../../src/migrate/index.ts';

const ws = new DirWorkspace(process.argv[2]!);
ws.recover();
const r = await applyPending(ws, { check: false });
const mode = process.argv[3];
if (mode === 'digest') process.stdout.write(`DIGEST ${treeDigest(await loadState(ws))} ${r.applied.map((a) => a.seq).join(',')}\n`);
