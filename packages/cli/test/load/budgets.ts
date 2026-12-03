/**
 * Budgets per scale, profile and step: wall time and peak RSS of the child process. Smoke budgets are generous (they
 * must hold on a laptop and catch only pathological slowdowns); a smoke run fails when a step exceeds them. Full
 * budgets are the AD §17.5 targets where AD states one (`check` 30 s cold, `bundle` 30 s, peak memory 2 GiB; the merge
 * driver 300 ms from UC-19) and the harness's own otherwise; a full run reports breaches and fails on them only with
 * `LOAD_ENFORCE=1`.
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
  // about 80-120 ms and 60-90 MB measured (lazy command loading, canonical reader): 10x headroom
  'merge-file': smoke(1_000, 256),
};

const GIB = 2048;
const AD_CHECK: Budget = { wallMs: 30_000, rssMb: GIB, source: 'AD §17.5 check cold 30 s, 2 GiB' };

const AD_APPLY: Budget = {
  wallMs: 60_000,
  rssMb: GIB,
  source: 'AD §17.5 migration preview (apply + reports) 60 s, 2 GiB',
};

const FULL_DEFAULTS: StepBudgets = {
  init: { wallMs: 120_000, rssMb: GIB, source: 'harness; AD §17.5 2 GiB' },
  'migration-apply': AD_APPLY,
  'migration-capture': { ...AD_APPLY, source: 'harness (capture re-applies: AD §17.5 apply 60 s), 2 GiB' },
  'migration-tidy': {
    ...AD_APPLY,
    source: 'harness (tidy applies twice to prove equivalence: AD §17.5 apply 60 s), 2 GiB',
  },
  diff: { wallMs: 60_000, rssMb: GIB, source: 'AD §17.5 diff 60 s, 2 GiB' },
  changelog: { wallMs: 60_000, rssMb: GIB, source: 'harness (AD §17.5 diff 60 s per merged range), 2 GiB' },
  'verify-history': {
    ...AD_CHECK,
    source: 'harness (AD §17.5 measured 12.1 s for 1,000 migrations; check 30 s), 2 GiB',
  },
  check: AD_CHECK,
  'check-md': AD_CHECK,
  'check-sarif': AD_CHECK,
  'fix-plan': { ...AD_CHECK, source: 'AD §17.5 check cold 30 s (fix --plan runs check), 2 GiB' },
  bundle: { wallMs: 30_000, rssMb: GIB, source: 'AD §17.5 bundle both outputs 30 s, 2 GiB' },
  rebase: {
    ...AD_APPLY,
    source: 'harness (rebase replays and re-applies once, then runs the gate: AD §17.5 apply 60 s), 2 GiB',
  },
  'merge-file': { wallMs: 300, rssMb: 512, source: 'AD UC-19 driver p95 300 ms' },
};

/** Steps made faster by the performance work, with their measured smoke times in the comments. */
const SMOKE_OVERRIDES: Overrides = {
  // 1,003 files: per-file atomic writes (2.7 s; 4.9 s with an fsync per file)
  'many-files': { init: smoke(15_000) },
  // parse caches shared by the sides and the replay steps (2.4 s and 1.1 s)
  // rebase against 20 merged migrations: 1.3 s measured
  'long-history': { changelog: smoke(20_000), 'verify-history': smoke(10_000), rebase: smoke(10_000) },
};

const FULL_OVERRIDES: Overrides = {
  'huge-operation': {
    'merge-file': { wallMs: 5_000, rssMb: 1024, source: 'harness (UC-19 states no target for a 50,000-line file)' },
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
  };
}

/** The one budget table. */
export const BUDGETS: Readonly<Record<Scale, Readonly<Record<ProfileName, StepBudgets>>>> = {
  smoke: table(SMOKE_DEFAULTS, SMOKE_OVERRIDES),
  full: table(FULL_DEFAULTS, FULL_OVERRIDES),
};

export function budgetOf(scale: Scale, profile: ProfileName, step: StepName): Budget {
  return BUDGETS[scale][profile][step];
}

/** Whether a measurement holds its budget (an unknown RSS holds). */
export function withinBudget(budget: Budget, wallMs: number, rssMb: number | undefined): boolean {
  return wallMs <= budget.wallMs && (rssMb === undefined || rssMb <= budget.rssMb);
}
