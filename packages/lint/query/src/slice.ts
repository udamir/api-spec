// Array slices `[start:end:step]` as the two engines Spectral uses evaluate them.

import type { SliceSpec } from "./types.ts"

const clamp = (value: number, length: number): number =>
  value < 0 ? Math.max(0, value + length) : Math.min(length, value)

/** nimma's `inBounds`, used when a value is negative. */
const nimmaInBounds = (spec: SliceSpec, index: number, length: number): boolean => {
  const { start, end, step } = spec
  const first = clamp(start, length)
  const last = clamp(end, length)
  return index >= first && index < last && (step === 1 || (last - Math.abs(step) > 0 && (index + start) % step === 0))
}

/** nimma 0.2.3: with a negative value it clamps; else an index past `start` matches only when `i % step === start`. */
const nimmaSlice = (spec: SliceSpec, index: number, length: number): boolean => {
  const { start, end, step } = spec
  if (start < 0 || end < 0 || step < 0) return nimmaInBounds(spec, index, length)
  if (index < start || index >= end) return false
  return step === 1 || index === start || index % step === start
}

/** jsonpath-plus: the usual slice; a zero step means 1, an end of 0 means the length, a negative step matches nothing. */
const standardSlice = (spec: SliceSpec, index: number, length: number): boolean => {
  const step = spec.step === 0 ? 1 : spec.step
  const first = clamp(spec.start, length)
  const last = clamp(spec.end === 0 ? length : spec.end, length)
  return step > 0 && index >= first && index < last && (index - first) % step === 0
}

/** True when array index `index` of an array of `length` items is selected (the caller handles rule `none`). */
export const sliceMatches = (spec: SliceSpec, index: number, length: number): boolean =>
  spec.rule === "nimma" ? nimmaSlice(spec, index, length) : standardSlice(spec, index, length)
