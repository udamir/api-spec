// Guard: the `aspec lint` command (`src/lint-command/`) and the engine stage's lint engine (`src/lint/engine*.ts`) name
// vendors only in preset or alias literals (`"spectral:oas"`) and in the files recorded in `vendor-neutral.allow.json`
// with their count of matching lines; a count may go down, never up. The scan and the vendor words are shared with the
// linter's guard. `ASPEC_VENDOR_ALLOW=write` rewrites the allowlist from the tree.

import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  allowlistOf,
  compare,
  readAllowlist,
  scan,
  writeAllowlist,
  writeMode,
} from '../../../lint/test/support/vendor-neutral.ts';

const ROOT = join(import.meta.dirname, '../..');
const ALLOW = join(import.meta.dirname, 'vendor-neutral.allow.json');

const SCOPE = {
  base: ROOT,
  roots: ['src/lint-command', 'src/lint'],
  include: (path: string) => path.startsWith('src/lint-command/') || /^src\/lint\/engine[^/]*\.ts$/.test(path),
};

describe('vendor-neutral lint command', () => {
  it('names vendors only in the allowlisted files', () => {
    const found = scan(SCOPE);
    if (writeMode()) writeAllowlist(ALLOW, allowlistOf(found));
    expect(compare(found, readAllowlist(ALLOW))).toEqual([]);
  });

  it('keeps the allowlist sorted by path', () => {
    expect(Object.keys(readAllowlist(ALLOW))).toEqual(Object.keys(readAllowlist(ALLOW)).sort());
  });
});
