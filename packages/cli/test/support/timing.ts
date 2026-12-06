// Load-robust timing gates for the complexity tests. Wall time on a shared machine only ever grows under load (other
// processes, garbage collection, compilation), so the minimum of several samples is the estimate that load moves
// least. A gate runs both operations once to warm them up (unless `warmUp` is false), then interleaves `rounds`
// samples of each (so a change of load meets both alike, the order alternating every round) and compares the minimums:
// the subject may take at most `factor` times the baseline. A comparison that fails is measured again, after a short
// pause, up to `attempts` times (a load spike), and then fails with every sample in the message.
//
// `expectLinear` is the complexity gate: eight times the size may take at most 32 times as long (linear with room for
// the garbage collection of a larger heap and for noise; quadratic growth would be 64 times).

export interface TimeRatioGate {
  /** The reference operation (for a complexity gate: the small size). */
  readonly baseline: () => unknown;
  /** The operation under the bound (for a complexity gate: the large size). */
  readonly subject: () => unknown;
  /** The subject's minimum may be at most this many times the baseline's. */
  readonly factor: number;
  /** A baseline faster than this many ms counts as this many (timer resolution); default 1. */
  readonly floor?: number;
  /** Interleaved samples of each operation per attempt; default 3. */
  readonly rounds?: number;
  /** Whether each attempt runs both operations once, untimed, first; default true. */
  readonly warmUp?: boolean;
  /** Measurements before the gate fails; default 3. */
  readonly attempts?: number;
}

/** The size ratio of `expectLinear` and its allowed time ratio. */
export const SIZE_RATIO = 8;
export const LINEAR_FACTOR = 32;

const sample = (run: () => unknown): number => {
  const started = performance.now();
  run();
  return performance.now() - started;
};

const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

const list = (samples: readonly number[]): string => samples.map((ms) => ms.toFixed(2)).join(', ');

/** One measurement: undefined when the subject is within the bound, else what was measured. */
const measure = (gate: TimeRatioGate): string | undefined => {
  const { baseline, subject, factor, floor = 1, rounds = 3 } = gate;
  if (gate.warmUp !== false) {
    baseline();
    subject();
  }
  const base: number[] = [];
  const subj: number[] = [];
  for (let round = 0; round < rounds; round++) {
    if (round % 2 === 0) {
      base.push(sample(baseline));
      subj.push(sample(subject));
    } else {
      subj.push(sample(subject));
      base.push(sample(baseline));
    }
  }
  const bound = factor * Math.max(Math.min(...base), floor);
  const best = Math.min(...subj);
  if (best < bound) return undefined;
  return `subject min ${best.toFixed(2)} ms >= ${bound.toFixed(2)} ms (${factor} x max(baseline min, ${floor} ms)); baseline [${list(base)}] ms, subject [${list(subj)}] ms`;
};

/** Fails unless the subject's minimum time is below `factor` times the baseline's (see the module comment). */
export const expectTimeRatio = (label: string, gate: TimeRatioGate): void => {
  const failures: string[] = [];
  const attempts = gate.attempts ?? 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) pause(100 * attempt);
    const failure = measure(gate);
    if (failure === undefined) return;
    failures.push(`attempt ${attempt}: ${failure}`);
  }
  throw new Error(`${label}: time ratio over the bound in ${attempts} attempts\n${failures.join('\n')}`);
};

/**
 * Fails unless `prepare(SIZE_RATIO * size)` runs in less than LINEAR_FACTOR times `prepare(size)` (minimums of
 * interleaved rounds after a warm-up, retried). `prepare` builds the input outside the timing and returns the timed
 * operation.
 */
export const expectLinear = (
  label: string,
  prepare: (size: number) => () => unknown,
  size: number,
  options: Pick<TimeRatioGate, 'floor' | 'rounds' | 'attempts'> = {},
): void => {
  expectTimeRatio(`${label}: ${SIZE_RATIO * size} against ${size}`, {
    ...options,
    baseline: prepare(size),
    subject: prepare(SIZE_RATIO * size),
    factor: LINEAR_FACTOR,
  });
};
