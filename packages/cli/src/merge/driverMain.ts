#!/usr/bin/env node
/**
 * Process entry of the git merge driver (`dist/aspec-merge-file.mjs`, AD §12.5): the same driver as
 * `aspec merge-file`, bound to argv, the environment and stderr. It exits only 0 (clean) or 1 (conflicts).
 */
import { mainDriver } from './driver.ts';

process.exitCode = await mainDriver(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  stderr: (text) => {
    process.stderr.write(text);
  },
});
