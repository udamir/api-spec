// The published entries the compatibility suite checks (design chapter 16 §16.4.8, stage TF), and whether a failure of
// an entry fails the suite (`enforce`) or is only reported (`report`: entries still in flux until T5/T7 land).

/** `enforce`: a check failure or an unreviewed API report diff fails the suite; `report`: printed only. */
export type Mode = "enforce" | "report"

export interface Entry {
  /** The subpath as in the `exports` map (`.`, `./rule`). */
  readonly subpath: string
  /**
   * The declaration file of the entry in the package (`dist/rule.d.mts`); absent for an entry without an API report
   * (an internal entry without a compatibility guarantee, still exported and checked as a package entry).
   */
  readonly types?: string
  /** The API report's file name (`rule` → `reports/<package>/rule.api.md`). */
  readonly report: string
  readonly mode: Mode
}

export interface PublishedPackage {
  readonly name: string
  /** The workspace directory, relative to `packages/`. */
  readonly dir: string
  /** The short name of its reports folder. */
  readonly short: string
  /** Package-level checks (publint's package messages, `files`, metadata). */
  readonly mode: Mode
  readonly entries: readonly Entry[]
}

/** An internal entry: exported and checked by publint and attw, without an API report (not frozen). */
const internal = (subpath: string, file: string): Entry => ({ subpath, report: file, mode: "enforce" })

const entry = (subpath: string, file: string, mode: Mode): Entry => ({
  subpath,
  types: `dist/${file}.d.mts`,
  report: file,
  mode,
})

export const PACKAGES: readonly PublishedPackage[] = [
  {
    name: "@api-spec/jv",
    dir: "jv",
    short: "jv",
    mode: "enforce",
    entries: [
      entry(".", "index", "enforce"),
      entry("./examples", "examples", "enforce"),
      // internal: no compatibility guarantee. The Spectral-kernel helpers `@api-spec/lint` runs on (it pins the exact jv
      // version); enforced so that every change to it is still reviewed in its report.
      entry("./internal", "internal", "enforce"),
    ],
  },
  {
    name: "@api-spec/yaml",
    dir: "yaml",
    short: "yaml",
    mode: "enforce",
    entries: [
      entry(".", "index", "enforce"),
      entry("./emit", "emit", "enforce"),
      // internal (D-184): the Spectral-flavoured reader of 1.0.0-rc.1 for @api-spec/lint's adapters only, which pin the
      // exact version; not frozen, so no API report
      internal("./spectral", "spectral"),
    ],
  },
  {
    name: "@api-spec/lint",
    dir: "lint",
    short: "lint",
    mode: "enforce",
    entries: [
      entry(".", "index", "enforce"),
      entry("./embed", "embed", "enforce"),
      entry("./rule", "rule", "enforce"),
      entry("./kinds", "kinds", "enforce"),
      entry("./convert", "convert", "enforce"),
      entry("./compat", "compat", "enforce"),
      entry("./reporters", "reporters", "enforce"),
      entry("./reporters/redocly", "reporters-redocly", "enforce"),
      // internal: no compatibility guarantee. What the `aspec lint` command of @api-spec/cli (same version) needs beyond
      // the public entries; not frozen, so no API report
      internal("./internal", "internal"),
    ],
  },
]

/** The subpaths each package's `exports` map must expose: its entries plus `./package.json`. */
export const exportedSubpaths = (pkg: PublishedPackage): string[] =>
  [...pkg.entries.map((item) => item.subpath), "./package.json"].sort()
