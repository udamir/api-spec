// Package versions of buf lint: a port of `protoversion.NewPackageVersionForPackage` of bufbuild/buf v1.75.0
// (Apache-2.0, Buf Technologies): the last package component `v<major>`, `v<major>test<suffix>`,
// `v<major>(alpha|beta)<minor>` or `v<major>p<patch>(alpha|beta)<minor>`, numbers >= 1.

import { itemAt } from "../../core/index.ts"

export type StabilityLevel = "stable" | "alpha" | "beta" | "test"

const INT32_MAX = 2 ** 31 - 1

/** Go's `strconv.ParseInt(s, 10, 32)` followed by a minimum check. */
const getNumber = (s: string, minimum: number): number | undefined => {
  if (!/^[+-]?\d+$/.test(s)) return undefined
  const value = Number(s)
  return value > INT32_MAX || value < minimum ? undefined : value
}

/** `getAlphaBetaMajorPatch`: `1` or `1p2`. */
const validMajorPatch = (remainder: string): boolean => {
  const at = remainder.indexOf("p")
  if (at === -1) return getNumber(remainder, 1) !== undefined
  return getNumber(remainder.slice(0, at), 1) !== undefined && getNumber(remainder.slice(at + 1), 1) !== undefined
}

const stabilityOf = (version: string): "stable" | "alpha" | "beta" | undefined => {
  const alpha = version.includes("alpha")
  const beta = version.includes("beta")
  if (alpha && beta) return undefined
  return alpha ? "alpha" : beta ? "beta" : "stable"
}

const unstableVersion = (version: string, level: "alpha" | "beta"): boolean => {
  const at = version.indexOf(level)
  const minor = version.slice(at + level.length)
  if (minor !== "" && getNumber(minor, 1) === undefined) return false
  return validMajorPatch(version.slice(0, at))
}

/** The stability level of a version component (`v1beta1`), or undefined when it is not a version. */
export const componentVersion = (component: string): StabilityLevel | undefined => {
  if (component.includes(".") || component.length < 2 || !component.startsWith("v")) return undefined
  const version = component.slice(1)
  const test = version.indexOf("test")
  if (test !== -1) return getNumber(version.slice(0, test), 1) === undefined ? undefined : "test"
  const level = stabilityOf(version)
  if (level === undefined) return undefined
  if (level === "stable") return getNumber(version, 1) === undefined ? undefined : "stable"
  return unstableVersion(version, level) ? level : undefined
}

/** The stability level of a package's version (its last component), or undefined: no package or no version. */
export const packageVersion = (pkg: string): StabilityLevel | undefined => {
  const parts = pkg.split(".")
  if (pkg === "" || parts.length < 2) return undefined
  return componentVersion(itemAt(parts, parts.length - 1))
}
