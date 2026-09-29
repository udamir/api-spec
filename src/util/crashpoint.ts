import { writeSync } from 'node:fs';

/**
 * Named step boundaries for crash-safety tests (E-15, E-16). When `APICLI_PAUSE_AT` names a boundary, the process
 * announces it on stderr and blocks, so a test harness can SIGKILL it exactly there. Never active in normal runs.
 */
export function boundary(name: string): void {
  const at = process.env.APICLI_PAUSE_AT;
  if (!at) return;
  const want = at.split(',');
  if (!want.includes(name)) return;
  writeSync(2, `APICLI_PAUSED ${name}\n`); // synchronous: stderr pipes are asynchronous on some platforms
  // block synchronously until killed (the harness sends SIGKILL); give up after 60 s
  const sab = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(sab, 0, 0, 60_000);
}
