/** Child process for the E-55 crash test: runs `prepare` in a repository; `ASPEC_PAUSE_AT` pauses it at a boundary. */
import { prepare } from '../../src/workflow/prepare.ts';

const [cwd, target] = process.argv.slice(2);
const r = await prepare({ cwd: cwd!, target: target!, engine: 'none', validate: false });
process.stdout.write(JSON.stringify({ status: r.status, commit: r.commit ?? null, findings: r.findings.map((f) => f.rule) }) + '\n');
