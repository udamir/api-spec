/** Bundle entry of `dist/apicli-merge-file.mjs` (DD §3, §6.14.1). */
import { runDriver } from './driver.ts';

const argv = process.argv.slice(2);
if (argv[0] === '--noop') {
  // cold-start probe: module graph loaded, nothing else (E-20 latency measurement)
  process.exit(0);
}
runDriver(argv).then(
  (code) => process.exit(code),
  (e) => { process.stderr.write(`apicli-merge-file: ${(e as Error).stack ?? e}\n`); process.exit(99); },
);
