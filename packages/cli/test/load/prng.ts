/**
 * A small seeded pseudo-random generator (mulberry32) for the load generators: the same seed gives the same sequence
 * on every machine, so a profile's input is byte-identical across runs. `Math.random()` is never used.
 */
import { sha256 } from '../../src/util/index.ts';

export interface Prng {
  /** A float in [0, 1) */
  next(): number;
  /** An integer in [0, n) */
  int(n: number): number;
  /** An integer in [min, max] */
  between(min: number, max: number): number;
  /** One element of a non-empty list */
  pick<T>(items: readonly T[]): T;
  /** True with probability `p` */
  chance(p: number): boolean;
  /** A lower-case word of `length` letters */
  word(length: number): string;
}

/** The 32-bit seed of a text (first 8 hex digits of its SHA-256). */
export function seedOf(text: string): number {
  return Number.parseInt(sha256(text).slice(0, 8), 16);
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** mulberry32 seeded with `seedOf(seed)`. */
export function prng(seed: string): Prng {
  let state = seedOf(seed) >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (n: number): number => Math.floor(next() * n);
  return {
    next,
    int,
    between: (min, max) => min + int(max - min + 1),
    pick: <T>(items: readonly T[]): T => {
      const item = items[int(items.length)];
      if (item === undefined) throw new Error('pick from an empty list');
      return item;
    },
    chance: (p) => next() < p,
    word: (length) => Array.from({ length }, () => LETTERS[int(LETTERS.length)] ?? 'a').join(''),
  };
}
