/**
 * `long-history`: 500 migrations (full scale), each adding a property to one of the object schemas and describing it.
 * After init every migration is applied and committed on `main`, one commit each (history `merged`): the inventory,
 * the history entries and the commits `changelog` and `check --verify-history` read. `rebase` replays a ticket branch cut
 * 20 migrations before the tip (`REBASE_BEHIND`) whose migration touches the file the last of them changed.
 */
import type { Migration } from '../../../src/migrate/index.ts';
import { allPaths, contract } from '../openapi.ts';
import type { Generated, Profile, Scale } from '../profile.ts';
import { modelSchemas, resources } from './manyOperations.ts';

interface Size {
  readonly migrations: number;
  readonly objects: number;
  readonly enums: number;
}

const SIZES: Record<Scale, Size> = {
  smoke: { migrations: 50, objects: 10, enums: 3 },
  full: { migrations: 500, objects: 50, enums: 10 },
};

/** Migration `HIST-<k>`: a property `h<k>` on `Model<k mod objects>`. */
export function historyMigration(k: number, objects: number): Migration {
  const tag = `HIST-${k}`;
  return {
    migration: tag,
    tag,
    title: `History step ${k}`,
    changes: [
      {
        file: `schemas/Model${k % objects}.yaml`,
        add: [{ path: `/properties/h${k}`, value: { type: 'string', description: `Added by ${tag}.` } }],
      },
    ],
  };
}

function generateSize(size: Size): Generated {
  const specs = resources({ resources: size.objects * 2, objects: size.objects, groups: 5 }).map((spec) => ({
    ...spec,
    operations: 2,
  }));
  const schemas = modelSchemas('long-history', { ...size, chain: 5 });
  const tags = Array.from({ length: 5 }, (_, g) => `grp${g}`);
  const migrations = Array.from({ length: size.migrations }, (_, k) => historyMigration(k + 1, size.objects));
  return {
    input: contract({ title: 'long-history', paths: allPaths(specs), schemas, tags }),
    migrations,
    edits: [],
    expectedFiles: Array.from({ length: size.objects }, (_, i) => `schemas/Model${i}.yaml`),
    shape: { endpoints: specs.length * 2, schemas: size.objects + size.enums + 1, migrations: size.migrations },
  };
}

export const LONG_HISTORY: Profile = {
  name: 'long-history',
  stresses: 'changelog, check --verify-history, rebase replay',
  generate: (scale) => generateSize(SIZES[scale]),
  history: 'merged',
  steps: ['init', 'check', 'fix-plan', 'bundle', 'changelog', 'verify-history', 'rebase', 'merge-file'],
  pending: [],
  sweep: {
    unit: 'migrations',
    sizes: { smoke: [25, 50, 100], full: [50, 100, 200, 500] },
    generate: (n) => generateSize({ migrations: n, objects: 50, enums: 10 }),
  },
};
