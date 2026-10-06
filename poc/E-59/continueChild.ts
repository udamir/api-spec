/** Child process for the E-59 crash test: runs `aspec rebase --continue`; `ASPEC_PAUSE_AT` pauses it at a boundary. */
import { rebaseContinue } from '../../src/change/rebase.ts';

const [cwd] = process.argv.slice(2);
const r = await rebaseContinue(cwd!);
process.stdout.write(JSON.stringify({ status: r.status, commit: r.commit ?? null }) + '\n');
