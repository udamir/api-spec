// The published entries the compatibility suite checks (design chapter 16 §16.4.8, stage TF), and whether a failure of
// an entry fails the suite (`enforce`) or is only reported (`report`: entries still in flux until T5/T7 land).

/** `enforce`: a check failure or an unreviewed API report diff fails the suite; `report`: printed only. */
export type Mode = "enforce" | "report"

export interface Entry {
  /** The subpath as in the `exports` map (`.`, `./rule`). */
  readonly subpath: string
  /** The declaration file of the entry in the package (`dist/rule.d.mts`); absent for an entry without types. */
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

const entry = (subpath: string, file: string, mode: Mode): Entry => ({
  subpath,
  types: `dist/${file}.d.mts`,
  report: file,
  mode,
})

export const PACKAGES: readonly PublishedPackage[] = [
  {
    name: "@aspec/jv",
    dir: "jv",
    short: "jv",
    mode: "enforce",
    entries: [
      entry(".", "index", "enforce"),
      entry("./examples", "examples", "enforce"),
      // internal: no compatibility guarantee. The Spectral-kernel helpers `@aspec/lint` runs on (it pins the exact jv
      // version); enforced so that every change to it is still reviewed in its report.
      entry("./internal", "internal", "enforce"),
    ],
  },
  {
    name: "@aspec/yaml",
    dir: "yaml",
    short: "yaml",
    mode: "enforce",
    entries: [entry(".", "index", "enforce")],
  },
  {
    name: "@aspec/lint",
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
      entry("./cli", "cli", "enforce"),
    ],
  },
]

/** The subpaths each package's `exports` map must expose: its entries plus `./package.json`. */
export const exportedSubpaths = (pkg: PublishedPackage): string[] =>
  [...pkg.entries.map((item) => item.subpath), "./package.json"].sort()
