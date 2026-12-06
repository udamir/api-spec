/**
 * Budgets per scale, profile and step: wall time and peak RSS of the child process. Each budget is about 1.5 times what
 * the step measured after the wave-5 performance work (`MEASURED`, the same laptop, other work running), so a
 * regression fails the suite; sub-second steps get a fixed headroom instead (`FLOOR_MS`). No budget exceeds its target:
 * the product target where there is one (`check` 30 s cold, `bundle` 30 s, migration preview 60 s, peak memory 2 GiB;
 * the merge driver 300 ms p95), the harness's own otherwise (`CEILINGS`). A smoke run fails when a step exceeds its
 * budget; a full run reports breaches and fails on them only with `LOAD_ENFORCE=1`.
 */
import type { ProfileName, Scale, StepName } from './profile.ts';

export interface Budget {
  readonly wallMs: number;
  readonly rssMb: number;
  /** Where the number comes from */
  readonly source: string;
}

type StepBudgets = Readonly<Record<StepName, Budget>>;
type Overrides = Partial<Readonly<Record<ProfileName, Partial<StepBudgets>>>>;
/** Wall ms and peak RSS MB measured per profile and step */
type Measured = Readonly<Record<ProfileName, Partial<Readonly<Record<StepName, readonly [number, number]>>>>>;

const HARNESS = 'harness';
const smoke = (wallMs: number, rssMb = 1536): Budget => ({ wallMs, rssMb, source: HARNESS });

const SMOKE_DEFAULTS: StepBudgets = {
  init: smoke(60_000),
  'migration-apply': smoke(60_000),
  check: smoke(60_000),
  'check-md': smoke(60_000),
  'check-sarif': smoke(60_000),
  'fix-plan': smoke(60_000),
  bundle: smoke(60_000),
  diff: smoke(60_000),
  changelog: smoke(60_000),
  'verify-history': smoke(60_000),
  'migration-capture': smoke(60_000),
  'migration-tidy': smoke(60_000),
  rebase: smoke(60_000),
  'merge-file': smoke(1_000, 256),
};

const GIB = 2048;
const TARGET_CHECK: Budget = { wallMs: 30_000, rssMb: GIB, source: 'target check cold 30 s, 2 GiB' };

const TARGET_APPLY: Budget = {
  wallMs: 60_000,
  rssMb: GIB,
  source: 'target migration preview (apply + reports) 60 s, 2 GiB',
};

const FULL_DEFAULTS: StepBudgets = {
  init: { wallMs: 120_000, rssMb: GIB, source: 'harness; target 2 GiB' },
  'migration-apply': TARGET_APPLY,
  'migration-capture': { ...TARGET_APPLY, source: 'harness (capture re-applies: target apply 60 s), 2 GiB' },
  'migration-tidy': {
    ...TARGET_APPLY,
    source: 'harness (tidy applies twice to prove equivalence: target apply 60 s), 2 GiB',
  },
  diff: { wallMs: 60_000, rssMb: GIB, source: 'target diff 60 s, 2 GiB' },
  changelog: { wallMs: 60_000, rssMb: GIB, source: 'harness (target diff 60 s per merged range), 2 GiB' },
  'verify-history': {
    ...TARGET_CHECK,
    source: 'harness (12.1 s measured for 1,000 migrations; target check 30 s), 2 GiB',
  },
  check: TARGET_CHECK,
  'check-md': TARGET_CHECK,
  'check-sarif': TARGET_CHECK,
  'fix-plan': { ...TARGET_CHECK, source: 'target check cold 30 s (fix --plan runs check), 2 GiB' },
  bundle: { wallMs: 30_000, rssMb: GIB, source: 'target bundle both outputs 30 s, 2 GiB' },
  rebase: {
    ...TARGET_APPLY,
    source: 'harness (rebase replays and re-applies once, then runs the gate: target apply 60 s), 2 GiB',
  },
  'merge-file': { wallMs: 300, rssMb: 512, source: 'target driver p95 300 ms' },
};

/**
 * The reference-graph profiles at smoke scale (10 and 20 schemas, under 70 tree files): the size of `deep-cascade`'s
 * smoke tree, whose steps take under a second and 200 MB; a reported condition (cycles, contradictions) must not cost
 * more than a few seconds and 512 MB (performance-001, -002, -003, -007).
 */
const GRAPH_SMOKE: Partial<StepBudgets> = Object.fromEntries(
  (['migration-apply', 'check', 'fix-plan', 'bundle', 'diff', 'changelog'] as const).map((step) => [
    step,
    { wallMs: 10_000, rssMb: 512, source: 'harness: a 10-20 schema graph, reported conditions within seconds' },
  ]),
);

const SMOKE_OVERRIDES: Overrides = { 'cyclic-allof': GRAPH_SMOKE, 'deep-allof': GRAPH_SMOKE };

const FULL_OVERRIDES: Overrides = {
  'huge-operation': {
    'merge-file': { wallMs: 5_000, rssMb: 1024, source: 'harness (no target for a 50,000-line file)' },
  },
};

function table(defaults: StepBudgets, overrides: Overrides): Readonly<Record<ProfileName, StepBudgets>> {
  const row = (name: ProfileName): StepBudgets => ({ ...defaults, ...overrides[name] });
  return {
    'many-operations': row('many-operations'),
    'many-files': row('many-files'),
    'huge-operation': row('huge-operation'),
    'many-changes': row('many-changes'),
    'wide-cascade': row('wide-cascade'),
    'deep-cascade': row('deep-cascade'),
    'many-issues': row('many-issues'),
    'long-history': row('long-history'),
    'cyclic-allof': row('cyclic-allof'),
    'deep-allof': row('deep-allof'),
  };
}

/** The targets no budget exceeds. */
export const CEILINGS: Readonly<Record<Scale, Readonly<Record<ProfileName, StepBudgets>>>> = {
  smoke: table(SMOKE_DEFAULTS, SMOKE_OVERRIDES),
  full: table(FULL_DEFAULTS, FULL_OVERRIDES),
};

/**
 * Wall ms and peak RSS MB per step after the wave-5 performance work: full scale one run of `LOAD_SCALE=full`, smoke
 * the larger of two runs (the same laptop, other work running). Update after a change that moves them on purpose.
 * `bundle` is the larger of that run and the wave-5 integration run, which added the lint engine's OA rules on every
 * output (BD-004 `lint`); `many-operations` `init` RSS is the larger of the two runs (garbage the collector had not
 * reached: the step itself did not change). `deep-allof` was measured after its change lists stopped growing with the
 * reference paths of the DAG (tests-01, performance-007); `cyclic-allof` is not measured yet (its budgets are targets).
 */
export const MEASURED: Readonly<Record<Scale, Measured>> = {
  smoke: {
    'many-operations': {
      init: [1308, 174],
      check: [299, 159],
      'fix-plan': [300, 159],
      bundle: [693, 190],
      diff: [366, 173],
      'merge-file': [82, 67],
    },
    'many-files': {
      init: [1892, 225],
      check: [442, 184],
      'fix-plan': [441, 184],
      bundle: [990, 247],
      'migration-capture': [1212, 235],
      'merge-file': [94, 69],
    },
    'huge-operation': {
      init: [305, 145],
      'migration-apply': [491, 181],
      check: [442, 199],
      'fix-plan': [473, 214],
      bundle: [598, 196],
      diff: [322, 214],
      'migration-capture': [578, 218],
      'merge-file': [113, 86],
    },
    'many-changes': {
      init: [977, 165],
      'migration-apply': [1562, 199],
      check: [563, 213],
      'fix-plan': [543, 213],
      bundle: [750, 188],
      diff: [476, 192],
      changelog: [467, 204],
      'migration-capture': [775, 221],
      'migration-tidy': [435, 202],
      'merge-file': [80, 65],
    },
    'wide-cascade': {
      init: [1005, 136],
      'migration-apply': [1558, 172],
      check: [436, 171],
      'fix-plan': [416, 169],
      bundle: [614, 185],
      diff: [335, 154],
      changelog: [312, 157],
      'merge-file': [82, 66],
    },
    'deep-cascade': {
      init: [511, 110],
      'migration-apply': [780, 142],
      check: [368, 125],
      'fix-plan': [349, 128],
      bundle: [409, 161],
      diff: [261, 114],
      changelog: [257, 111],
      'merge-file': [81, 61],
    },
    'many-issues': {
      init: [983, 121],
      check: [260, 127],
      'check-md': [259, 123],
      'check-sarif': [257, 127],
      'fix-plan': [260, 127],
      bundle: [257, 127],
      'merge-file': [82, 65],
    },
    'long-history': {
      init: [490, 109],
      check: [354, 125],
      'fix-plan': [352, 132],
      bundle: [625, 162],
      changelog: [1502, 183],
      'verify-history': [869, 186],
      rebase: [1146, 162],
      'merge-file': [82, 64],
    },
    'cyclic-allof': {},
    'deep-allof': {
      init: [992, 108],
      'migration-apply': [1035, 167],
      check: [685, 165],
      'fix-plan': [730, 162],
      bundle: [776, 165],
      diff: [517, 114],
      changelog: [503, 110],
      'merge-file': [149, 62],
    },
  },
  full: {
    'many-operations': {
      init: [8481, 1019],
      check: [2600, 648],
      'fix-plan': [2557, 655],
      bundle: [8564, 1190],
      diff: [4199, 834],
      'merge-file': [167, 113],
    },
    'many-files': {
      init: [27227, 1233],
      check: [5123, 1019],
      'fix-plan': [4828, 977],
      bundle: [14865, 1672],
      'migration-capture': [14032, 1695],
      'merge-file': [189, 162],
    },
    'huge-operation': {
      init: [797, 293],
      'migration-apply': [1588, 440],
      check: [1388, 428],
      'fix-plan': [1409, 459],
      bundle: [2109, 555],
      diff: [1047, 504],
      'migration-capture': [1953, 492],
      'merge-file': [273, 205],
    },
    'many-changes': {
      init: [5051, 385],
      'migration-apply': [9787, 507],
      check: [2696, 373],
      'fix-plan': [2674, 430],
      bundle: [5566, 573],
      diff: [3022, 748],
      changelog: [2932, 785],
      'migration-capture': [4490, 567],
      'migration-tidy': [1906, 338],
      'merge-file': [100, 80],
    },
    'wide-cascade': {
      init: [12587, 512],
      'migration-apply': [21805, 858],
      check: [3021, 631],
      'fix-plan': [2963, 570],
      bundle: [6627, 884],
      diff: [3189, 475],
      changelog: [2688, 518],
      'merge-file': [133, 107],
    },
    'deep-cascade': {
      init: [815, 114],
      'migration-apply': [1361, 167],
      check: [492, 168],
      'fix-plan': [505, 169],
      bundle: [841, 180],
      diff: [398, 162],
      changelog: [386, 157],
      'merge-file': [79, 64],
    },
    'many-issues': {
      init: [12527, 423],
      check: [1285, 500],
      'check-md': [1350, 438],
      'check-sarif': [1303, 501],
      'fix-plan': [1277, 502],
      bundle: [1375, 499],
      'merge-file': [129, 107],
    },
    'long-history': {
      init: [1511, 178],
      check: [856, 193],
      'fix-plan': [776, 192],
      bundle: [1524, 234],
      changelog: [28666, 865],
      'verify-history': [9919, 709],
      rebase: [2231, 260],
      'merge-file': [85, 66],
    },
    'cyclic-allof': {},
    'deep-allof': {
      init: [1027, 147],
      'migration-apply': [1834, 207],
      check: [794, 192],
      'fix-plan': [734, 187],
      bundle: [712, 186],
      diff: [506, 167],
      changelog: [509, 158],
      'merge-file': [107, 65],
    },
  },
};

/** The factor on measured wall time and peak RSS. */
export const HEADROOM = 1.5;
/** Fixed wall-time headroom of steps that take well under a second (process start and noise dominate them). */
export const FLOOR_MS: Readonly<Record<Scale, number>> = { smoke: 1000, full: 500 };

function measuredBudget(scale: Scale, ceiling: Budget, measured: readonly [number, number] | undefined): Budget {
  if (measured === undefined) return ceiling;
  const [wallMs, rssMb] = measured;
  const wall = Math.min(ceiling.wallMs, Math.max(Math.ceil(wallMs * HEADROOM), wallMs + FLOOR_MS[scale]));
  const rss = Math.min(ceiling.rssMb, Math.ceil(rssMb * HEADROOM));
  return { wallMs: wall, rssMb: rss, source: `measured ${wallMs} ms, ${rssMb} MB x ${HEADROOM}; ${ceiling.source}` };
}

function budgets(scale: Scale): Readonly<Record<ProfileName, StepBudgets>> {
  const ceilings = CEILINGS[scale];
  const profile = (name: ProfileName): StepBudgets => {
    const of = (step: StepName): Budget => measuredBudget(scale, ceilings[name][step], MEASURED[scale][name][step]);
    return {
      init: of('init'),
      'migration-apply': of('migration-apply'),
      check: of('check'),
      'check-md': of('check-md'),
      'check-sarif': of('check-sarif'),
      'fix-plan': of('fix-plan'),
      bundle: of('bundle'),
      diff: of('diff'),
      changelog: of('changelog'),
      'verify-history': of('verify-history'),
      'migration-capture': of('migration-capture'),
      'migration-tidy': of('migration-tidy'),
      rebase: of('rebase'),
      'merge-file': of('merge-file'),
    };
  };
  return {
    'many-operations': profile('many-operations'),
    'many-files': profile('many-files'),
    'huge-operation': profile('huge-operation'),
    'many-changes': profile('many-changes'),
    'wide-cascade': profile('wide-cascade'),
    'deep-cascade': profile('deep-cascade'),
    'many-issues': profile('many-issues'),
    'long-history': profile('long-history'),
    'cyclic-allof': profile('cyclic-allof'),
    'deep-allof': profile('deep-allof'),
  };
}

/** The one budget table. */
export const BUDGETS: Readonly<Record<Scale, Readonly<Record<ProfileName, StepBudgets>>>> = {
  smoke: budgets('smoke'),
  full: budgets('full'),
};

export function budgetOf(scale: Scale, profile: ProfileName, step: StepName): Budget {
  return BUDGETS[scale][profile][step];
}

/** Whether a measurement holds its budget (an unknown RSS holds). */
export function withinBudget(budget: Budget, wallMs: number, rssMb: number | undefined): boolean {
  return wallMs <= budget.wallMs && (rssMb === undefined || rssMb <= budget.rssMb);
}
