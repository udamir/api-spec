import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { note, POC_ROOT } from '../lib.ts';
import { EXPERIMENTS } from '../experiments.ts';

describe('E-39 replaced', () => {
  it('TC-E39-01 replaced by E-54, E-55 and E-60', () => {
    for (const id of ['E-54', 'E-55', 'E-60']) {
      expect(existsSync(join(POC_ROOT, id, `${id}.test.ts`)), id).toBe(true);
      expect(EXPERIMENTS.some((e) => e.id === id), id).toBe(true);
    }
    note('E-39', 'Replaced (EMD 0.4): semantic entity versions and lock lines of EMD 0.3 gave way to ticket-stamped revisions. Stamping is tested in E-54, the conflict-free merge guarantee of prepare in E-55, and the change-control rules in E-60; the 0.3 question of which bump a change gets disappeared because breaking changes create v<n+1> endpoints (E-56).');
  });
});
