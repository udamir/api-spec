// The e2e suite's child-process helper: a child that closes stdin before its input is written (EPIPE, which load
// makes likely for any child that exits fast) resolves with the child's own result instead of an unhandled error.
import { describe, expect, it } from 'vite-plus/test';
import { runProcess, UNREAD_INPUT } from './support/process.ts';

const options = { cwd: process.cwd(), env: process.env };
/** Far more than a pipe buffer holds, so the write is still pending when the child exits. */
const LARGE = 'x'.repeat(8 * 1024 * 1024);

describe('runProcess', () => {
  it('resolves when the child exits without reading its input (EPIPE)', async () => {
    for (let round = 0; round < 5; round++) {
      const result = await runProcess(process.execPath, ['-e', 'process.exit(3)'], { ...options, input: LARGE });
      expect(result.exitCode).toBe(3);
      expect(result.stderr).toContain(UNREAD_INPUT);
    }
  });

  it('resolves without a note when the child exits early and was given no input', async () => {
    const result = await runProcess(process.execPath, ['-e', 'process.exit(0)'], options);
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
  });

  it('passes the input to a child that reads it', async () => {
    const script = 'let n = 0; process.stdin.on("data", (c) => { n += c.length }).on("end", () => console.log(n))';
    const result = await runProcess(process.execPath, ['-e', script], { ...options, input: LARGE });
    expect(result).toMatchObject({ exitCode: 0, stdout: `${String(LARGE.length)}\n`, stderr: '' });
  });
});
