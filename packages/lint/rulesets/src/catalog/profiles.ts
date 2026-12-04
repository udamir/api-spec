// Profiles and compat modes (design 14 §14.3, D-54): which profile a vendor's settings use, and the `--compat` values.

import type { CompatMode, Profile, Vendor } from "./types.ts"

/** The values of `--compat` and of `compat` in `fast-lint.yaml`. */
export const COMPAT_MODES: readonly CompatMode[] = ["auto", "spectral", "redocly", "vacuum", "native"]

export const isCompatMode = (value: unknown): value is CompatMode => COMPAT_MODES.some((mode) => mode === value)

/**
 * The profile of a setting written as a vendor's id: Spectral's ids (and parser-js's and the Spectral OWASP
 * ruleset's, which run as Spectral rules) the `spectral` profile, Redocly's the `redocly` profile; vacuum's ids use
 * the native profile with vacuum's pins (no vacuum profile, D-54), buf's and api-linter's the native rules.
 */
export const VENDOR_PROFILES: Readonly<Record<Vendor, Profile>> = {
  spectral: "spectral",
  "asyncapi-parser": "spectral",
  "spectral-owasp": "spectral",
  redocly: "redocly",
  vacuum: "native",
  buf: "native",
  "api-linter": "native",
}
