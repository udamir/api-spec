/**
 * The load harness itself (fast; part of the load project): the generators are deterministic and produce the stated
 * shapes at both scales, the migrations they write are valid, RSS readings parse, the budget table is complete.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { DEFAULT_TAG_PATTERN } from '../../src/layout/index.ts';
import { parseMigration, tagFindings, writeMigration } from '../../src/migrate/index.ts';
import { CHANGE_LISTS } from '../../src/revision/index.ts';
import { isJsonArray, isJsonObject, type Json } from '../../src/util/index.ts';
import { serializeYaml } from '../../src/yaml/index.ts';
import { tempDir } from '../support/tempDir.ts';
import { BUDGETS, CEILINGS, FLOOR_MS, HEADROOM, MEASURED, budgetOf, withinBudget } from './budgets.ts';
import { measure, parseTimeCpu, parseTimeRss, readProbe, rssMethod, stripTimeReport } from './measure.ts';
import { DEFAULT_STEPS, PROFILE_NAMES, SCALES, STEP_NAMES, type Generated } from './profile.ts';
import { PROFILES, selectProfiles } from './profiles/index.ts';
import { prng, seedOf } from './prng.ts';
import { summaryTable, type ProfileResult } from './results.ts';
import { reportCounts } from './steps.ts';
import { MAX_EXPONENT, fitProblem, fitStep, growthExponent, sweepTable, type SweepRow } from './sweep.ts';

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace']);

function objectAt(value: Json | undefined): Readonly<Record<string, Json>> {
  return value !== undefined && isJsonObject(value) ? value : {};
}

function operationCount(input: Generated['input']): number {
  return Object.values(objectAt(input['paths'])).reduce<number>(
    (sum, item) => sum + Object.keys(objectAt(item)).filter((key) => HTTP_METHODS.has(key)).length,
    0,
  );
}

function schemaCount(input: Generated['input']): number {
  return Object.keys(objectAt(objectAt(input['components'])['schemas'])).length;
}

/** Properties of a nested schema and its depth in object levels. */
function schemaShape(schema: Json | undefined): { properties: number; depth: number } {
  const properties = objectAt(objectAt(schema)['properties']);
  let count = 0;
  let depth = 0;
  for (const child of Object.values(properties)) {
    count += 1;
    if (objectAt(child)['type'] === 'object') {
      const inner = schemaShape(child);
      count += inner.properties;
      depth = Math.max(depth, inner.depth);
    }
  }
  return { properties: count, depth: depth + 1 };
}

function changeCount(generated: Generated): { files: number; changes: number } {
  const groups = generated.migrations.flatMap((migration) => migration.changes);
  const changes = groups
    .flatMap((group) => CHANGE_LISTS.map((list) => group[list]?.length ?? 0))
    .reduce((sum, count) => sum + count, 0);
  return { files: new Set(groups.map((group) => group.file)).size, changes };
}

function draw(seed: string): number[] {
  const rng = prng(seed);
  return Array.from({ length: 5 }, () => rng.next());
}

describe('prng', () => {
  it('repeats a sequence for a seed and differs between seeds', () => {
    expect(draw('a')).toEqual(draw('a'));
    expect(draw('a')).not.toEqual(draw('b'));
    expect(seedOf('a')).toBe(seedOf('a'));
  });

  it('stays in range', () => {
    const rng = prng('range');
    for (let i = 0; i < 1000; i++) {
      expect(rng.int(7)).toBeLessThan(7);
      const value = rng.between(3, 5);
      expect(value >= 3 && value <= 5).toBe(true);
    }
    expect(rng.word(6)).toMatch(/^[a-z]{6}$/);
    expect(() => rng.pick([])).toThrow();
  });
});

describe('generators', () => {
  for (const name of PROFILE_NAMES)
    it(`${name} is deterministic and imports as OpenAPI 3.1`, () => {
      const profile = PROFILES[name];
      const first = profile.generate('smoke');
      expect(serializeYaml(profile.generate('smoke').input)).toBe(serializeYaml(first.input));
      expect(first.input['openapi']).toBe('3.1.0');
      expect(operationCount(first.input)).toBe(first.shape['endpoints']);
      for (const migration of first.migrations) {
        const parsed = parseMigration(writeMigration(migration), { file: `migrations/${migration.tag}.yaml` });
        expect(parsed.findings).toEqual([]);
        const tags =
          parsed.migration === undefined ? [] : tagFindings(parsed.migration, { tagPattern: DEFAULT_TAG_PATTERN });
        expect(tags).toEqual([]);
      }
    });

  it('produce the full-scale shapes of SCENARIO.md', () => {
    const operations = PROFILES['many-operations'].generate('full');
    expect([operationCount(operations.input), schemaCount(operations.input)]).toEqual([5000, 601]);

    const files = PROFILES['many-files'].generate('full');
    expect(files.shape['treeFiles']).toBe(20_000);
    expect(schemaCount(files.input)).toBe(14_001);

    const huge = PROFILES['huge-operation'].generate('full');
    const schemas = objectAt(objectAt(huge.input['components'])['schemas']);
    expect(schemaShape(schemas['HugeRequest'])).toEqual({ properties: 2000, depth: 12 });
    expect(schemaShape(schemas['HugeResponse'])).toEqual({ properties: 2000, depth: 12 });

    expect(changeCount(PROFILES['many-changes'].generate('full'))).toEqual({ files: 1000, changes: 5000 });
    expect(operationCount(PROFILES['wide-cascade'].generate('full').input)).toBe(3000);
    expect(PROFILES['deep-cascade'].generate('full').shape['chain']).toBe(40);
    expect(operationCount(PROFILES['many-issues'].generate('full').input)).toBe(3000);
    expect(PROFILES['long-history'].generate('full').migrations).toHaveLength(500);
    expect(PROFILES['cyclic-allof'].generate('full').shape).toEqual({ schemas: 20, compositions: 4, endpoints: 40 });
    expect(PROFILES['deep-allof'].generate('full').shape).toEqual({ schemas: 50, compositions: 9, endpoints: 100 });
  });

  for (const name of PROFILE_NAMES)
    it(`${name} sweeps over increasing sizes with deterministic, growing inputs`, () => {
      const { sweep } = PROFILES[name];
      for (const scale of SCALES) {
        const sizes = sweep.sizes[scale];
        expect(sizes.length).toBeGreaterThanOrEqual(3);
        expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
      }
      const [small = 0, large = 0] = sweep.sizes.smoke;
      const bytes = (n: number): number => JSON.stringify(sweep.generate(n)).length;
      expect(serializeYaml(sweep.generate(small).input)).toBe(serializeYaml(sweep.generate(small).input));
      expect(bytes(large)).toBeGreaterThan(bytes(small));
    });

  it('the reference graphs: one planted contradiction per composition, cycles only in the ring', () => {
    const nodes = (name: 'cyclic-allof' | 'deep-allof'): Readonly<Record<string, Json>> =>
      objectAt(objectAt(PROFILES[name].generate('smoke').input['components'])['schemas']);
    for (const name of ['cyclic-allof', 'deep-allof'] as const) {
      const composed = Object.values(nodes(name)).filter((schema) => objectAt(schema)['allOf'] !== undefined);
      expect(composed.length).toBe(PROFILES[name].generate('smoke').shape['compositions']);
      for (const schema of composed) {
        const members = objectAt(schema)['allOf'];
        const [target, own] = isJsonArray(members) ? members : [];
        expect(objectAt(objectAt(own)['properties'])['p0']).toMatchObject({ type: 'array' });
        expect(objectAt(target)['$ref']).toMatch(/^#\/components\/schemas\/Node\d+$/);
      }
    }
    // the ring closes: the last node (a composition) points back to the first
    expect(JSON.stringify(nodes('cyclic-allof')['Node9'])).toContain('"next":{"$ref":"#/components/schemas/Node0"}');
    expect(objectAt(nodes('deep-allof')['Node19'])['properties']).not.toHaveProperty('next');
  });
});

describe('profile selection', () => {
  it('selects every profile, a list, or refuses an unknown one', () => {
    expect(selectProfiles(undefined).map((profile) => profile.name)).toEqual([...PROFILE_NAMES]);
    expect(selectProfiles(' huge-operation, many-files ').map((profile) => profile.name)).toEqual([
      'huge-operation',
      'many-files',
    ]);
    expect(() => selectProfiles('nope')).toThrow(/unknown profile/);
  });
});

describe('budgets', () => {
  it('give every scale, profile and step a budget', () => {
    for (const scale of SCALES)
      for (const name of PROFILE_NAMES)
        for (const step of STEP_NAMES) {
          const budget = budgetOf(scale, name, step);
          expect(budget.wallMs).toBeGreaterThan(0);
          expect(budget.rssMb).toBeGreaterThan(0);
        }
    expect(BUDGETS.full['many-operations'].check.source).toMatch(/AD §17\.5/);
  });

  it('are about 1.5 times the measured values, never above the targets', () => {
    const cases = SCALES.flatMap((scale) =>
      PROFILE_NAMES.flatMap((name) => STEP_NAMES.map((step) => ({ scale, name, step }))),
    );
    for (const { scale, name, step } of cases) {
      const budget = budgetOf(scale, name, step);
      const ceiling = CEILINGS[scale][name][step];
      const [wallMs, rssMb] = MEASURED[scale][name][step] ?? [ceiling.wallMs, ceiling.rssMb / HEADROOM];
      const wall = Math.max(Math.ceil(wallMs * HEADROOM), wallMs + FLOOR_MS[scale]);
      expect(budget.wallMs).toBe(Math.min(ceiling.wallMs, wall));
      expect(budget.rssMb).toBe(Math.min(ceiling.rssMb, Math.ceil(rssMb * HEADROOM)));
    }
    // every step a profile runs was measured at both scales, but the reference-graph profiles': their steps fail today
    // (performance-001, -007, tests-01), so their budgets are targets until a fixed CLI is measured
    const unmeasured = new Set(['cyclic-allof', 'deep-allof']);
    for (const profile of Object.values(PROFILES).filter((item) => !unmeasured.has(item.name)))
      for (const step of profile.steps ?? DEFAULT_STEPS)
        for (const scale of SCALES) expect(MEASURED[scale][profile.name][step], `${scale} ${step}`).toBeDefined();
    expect(budgetOf('smoke', 'cyclic-allof', 'check')).toMatchObject({ wallMs: 10_000, rssMb: 512 });
    expect(budgetOf('full', 'deep-allof', 'bundle').source).toMatch(/AD §17\.5/);
  });

  it('hold when time and memory are within', () => {
    const budget = { wallMs: 100, rssMb: 10, source: 'test' };
    expect([withinBudget(budget, 100, 10), withinBudget(budget, 101, 1), withinBudget(budget, 1, 11)]).toEqual([
      true,
      false,
      false,
    ]);
    expect(withinBudget(budget, 1, undefined)).toBe(true);
  });
});

describe('measurement', () => {
  it('reads peak RSS from /usr/bin/time on macOS and Linux', () => {
    const mac =
      'cli stderr\n        1.20 real         0.90 user         0.10 sys\n  104857600  maximum resident set size\n';
    expect(parseTimeRss(mac, 'time-l')).toBe(104_857_600);
    expect(stripTimeReport(mac, 'time-l')).toBe('cli stderr');
    const linux = 'cli stderr\n\tCommand being timed: "node x"\n\tMaximum resident set size (kbytes): 2048\n';
    expect(parseTimeRss(linux, 'time-v')).toBe(2_097_152);
    expect(stripTimeReport(linux, 'time-v')).toBe('cli stderr');
    expect(parseTimeRss('nothing', 'time-v')).toBeUndefined();
    expect(parseTimeCpu(mac, 'time-l')).toBeCloseTo(1000);
    const linuxCpu = `${linux}\tUser time (seconds): 0.75\n\tSystem time (seconds): 0.05\n`;
    expect(parseTimeCpu(linuxCpu, 'time-v')).toBeCloseTo(800);
    expect([parseTimeCpu('nothing', 'time-l'), parseTimeCpu(linux, 'time-v')]).toEqual([undefined, undefined]);
    expect(stripTimeReport('kept', 'probe')).toBe('kept');
  });

  it('chooses the method by platform', () => {
    expect(rssMethod({ LOAD_RSS: 'probe' })).toBe('probe');
    expect(rssMethod({}, 'win32')).toBe('probe');
  });

  for (const method of ['probe', rssMethod({})] as const)
    it(`measures a child process (${method})`, async () => {
      const dir = (await tempDir()).path;
      const script = join(dir, 'child.mjs');
      await writeFile(
        script,
        "const big = Buffer.alloc(64 * 1024 * 1024, 1); process.stdout.write('x'.repeat(big[0] + 9)); process.exitCode = 3;\n",
      );
      const run = await measure({ script, args: [], cwd: dir, timeoutMs: 30_000, scratch: dir, method });
      expect([run.exitCode, run.stdout.byteLength, run.timedOut]).toEqual([3, 10, false]);
      expect(run.peakRss).toBeGreaterThan(64 * 1024 * 1024);
      expect(run.wallMs).toBeGreaterThan(0);
      expect(run.cpuMs).toBeGreaterThan(0);
    });

  it('reads the probe file, partly or not at all', async () => {
    const dir = (await tempDir()).path;
    const file = join(dir, 'probe.out');
    await writeFile(file, '2048 1500000');
    expect(await readProbe(file)).toEqual({ peakRss: 2_097_152, cpuMs: 1500 });
    await writeFile(file, '2048');
    expect(await readProbe(file)).toEqual({ peakRss: 2_097_152 });
    expect(await readProbe(join(dir, 'missing'))).toEqual({});
  });

  it('kills a child at its time limit', async () => {
    const dir = (await tempDir()).path;
    const script = join(dir, 'hang.mjs');
    await writeFile(script, 'setInterval(() => {}, 1000);\n');
    const run = await measure({ script, args: [], cwd: dir, timeoutMs: 300, scratch: dir, method: 'probe' });
    expect(run.timedOut).toBe(true);
  });
});

describe('results', () => {
  it('read report counts and render the summary table', () => {
    expect(reportCounts(Buffer.from('{"counts":{"total":3,"byRule":{"OA-007":3}}}'))).toEqual({
      total: 3,
      byRule: { 'OA-007': 3 },
    });
    expect(reportCounts(Buffer.from('# markdown'))).toBeUndefined();
    const result: ProfileResult = {
      profile: 'deep-cascade',
      scale: 'smoke',
      stresses: 'cascade depth',
      environment: { node: 'v0', platform: 'test', arch: 'x', rss: 'probe' },
      shape: { chain: 20 },
      measured: { treeFiles: 63 },
      steps: DEFAULT_STEPS.slice(0, 1).map((step) => ({
        profile: 'deep-cascade',
        step,
        scale: 'smoke',
        wallMs: 12.34,
        cpuMs: 20,
        peakRssMb: null,
        outputBytes: 5,
        exitCode: 0,
        expectedExit: 0,
        budget: budgetOf('smoke', 'deep-cascade', step),
        status: 'ok',
      })),
      pending: ['impact'],
    };
    const table = summaryTable([result]);
    const { wallMs, rssMb } = budgetOf('smoke', 'deep-cascade', 'init');
    expect(table).toContain(`| deep-cascade | init | smoke | 12.3 | 20 | – | 5 | 0 | ${wallMs} | ${rssMb} | ok |`);
    expect(table).toContain('- **deep-cascade**: chain 20, treeFiles 63');
    expect(table).toContain('Pending (registered, waiting for their command): deep-cascade: impact.');
  });
});

const row = (size: number, cpuMs: number | null, peakRssMb: number | null, exitCode = 0): SweepRow => ({
  size,
  step: 'check',
  wallMs: cpuMs ?? size,
  cpuMs,
  peakRssMb,
  exitCode,
  expectedExit: 0,
});

describe('sweep', () => {
  it('fits the growth exponent on log-log axes', () => {
    expect(
      growthExponent([
        [10, 100],
        [20, 200],
        [40, 400],
      ]),
    ).toBeCloseTo(1);
    expect(
      growthExponent([
        [10, 100],
        [20, 400],
        [40, 1600],
      ]),
    ).toBeCloseTo(2);
    expect(
      growthExponent([
        [10, 5],
        [100, 5],
      ]),
    ).toBeCloseTo(0);
    expect(growthExponent([[10, 5]])).toBeNaN();
  });

  it('fits CPU time and RSS, falls back to wall time, leaves out unexpected exits', () => {
    const linear = [row(100, 1000, 100), row(200, 2000, 200), row(400, 4000, 400)];
    expect(fitStep('check', linear)).toMatchObject({ time: 'cpu', sizes: [100, 200, 400] });
    expect(fitStep('check', linear).timeExponent).toBeCloseTo(1);
    expect(fitProblem(fitStep('check', linear), 3)).toBeUndefined();
    const wall = fitStep('check', [row(100, null, null), row(400, null, null)]);
    expect([wall.time, wall.rssExponent]).toEqual(['wall', Number.NaN]);
    expect(wall.timeExponent).toBeCloseTo(1);
    const square = [row(100, 1000, 100), row(200, 4000, 400), row(400, 16_000, 1600, 1)];
    expect(fitProblem(fitStep('check', square), 3)).toBe('check: ran as expected at 2 of 3 sizes');
    const problem = fitProblem(fitStep('check', square.slice(0, 2)), 2);
    expect(problem).toBe(`check: cpu time grows as n^2.00, peak RSS grows as n^2.00 (limit n^${MAX_EXPONENT})`);
  });

  it('renders the sweep table', () => {
    const rows = [row(100, 1000, 100), row(200, 2000, 200)];
    const table = sweepTable('endpoints', rows, [fitStep('check', rows)]);
    expect(table).toContain('| check | 100, 200 | cpu 1000, 2000 | 100, 200 | 1.00 | 1.00 |');
  });
});
