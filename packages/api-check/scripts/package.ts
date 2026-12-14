// Package checks on the packed tarballs (design chapter 16 §16.4.8): publint (strict) and arethetypeswrong (ESM-only
// profile: Node16 from ESM and bundler resolution; CommonJS and node10 are not supported), the `exports` map (exactly
// the public entries, every target shipped, `types` first, no development-only condition), no `@internal`
// declaration left in the published declaration files, and the notice files (a `NOTICE` listed in `files` is shipped
// non-empty; a package's `notShipped` files are not in its tarball).

import { execFileSync } from "node:child_process"
import { closeSync, existsSync, openSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { publint } from "publint"
import { formatMessage } from "publint/utils"
import { exportedSubpaths, PACKAGES, type Mode, type PublishedPackage } from "../entries.ts"
import { installed, ROOT, tarball, WORK } from "./pack.ts"

export interface Finding {
  readonly pkg: string
  readonly check: "publint" | "attw" | "exports" | "internal" | "files"
  /** The entry the finding is about; undefined for the package as a whole. */
  readonly subpath: string | undefined
  readonly message: string
  readonly mode: Mode
}

const modeOf = (pkg: PublishedPackage, subpath: string | undefined): Mode =>
  pkg.entries.find((entry) => entry.subpath === subpath)?.mode ?? pkg.mode

const finding = (pkg: PublishedPackage, check: Finding["check"], subpath: string | undefined, message: string) => ({
  pkg: pkg.name,
  check,
  subpath,
  message,
  mode: modeOf(pkg, subpath),
})

const manifest = (pkg: PublishedPackage): { readonly exports?: Readonly<Record<string, unknown>> } =>
  JSON.parse(readFileSync(join(installed(pkg), "package.json"), "utf8")) as { exports?: Record<string, unknown> }

/** publint's messages; one under `exports["./x"]` belongs to that entry. */
const publintFindings = async (pkg: PublishedPackage): Promise<Finding[]> => {
  const dir = installed(pkg)
  const { messages } = await publint({ pkgDir: dir, pack: false, strict: true, level: "suggestion" })
  const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>
  return messages.map((message) => {
    const subpath = message.path[0] === "exports" ? message.path[1] : undefined
    return finding(pkg, "publint", subpath, `${message.type}: ${formatMessage(message, json) ?? message.code}`)
  })
}

interface AttwProblem {
  readonly kind: string
  readonly entrypoint?: string
  readonly resolutionKind?: string
}

/** Resolutions an ESM-only package does not support (`--profile esm-only`). */
const UNSUPPORTED = new Set(["node10", "node16-cjs"])

const attwFindings = (pkg: PublishedPackage): Finding[] => {
  const attw = join(ROOT, "node_modules", ".bin", "attw")
  // attw exits before a pipe drains (its report is cut at 64 KiB), so it writes to a file
  const file = join(WORK, `attw-${pkg.short}.json`)
  const out = openSync(file, "w")
  try {
    execFileSync(attw, [tarball(pkg), "--format", "json"], { stdio: ["ignore", out, "pipe"] })
  } catch {
    // attw exits non-zero when it finds problems; the report is written either way
  } finally {
    closeSync(out)
  }
  const report = JSON.parse(readFileSync(file, "utf8")) as { readonly problems?: Readonly<Record<string, readonly AttwProblem[]>> }
  return Object.values(report.problems ?? {})
    .flat()
    .filter((problem) => problem.resolutionKind === undefined || !UNSUPPORTED.has(problem.resolutionKind))
    .map((problem) =>
      finding(pkg, "attw", problem.entrypoint, `${problem.kind} (${problem.resolutionKind ?? "any resolution"})`),
    )
}

/** Conditions a published `exports` map may use. */
const CONDITIONS = ["types", "default"]

const targetFindings = (pkg: PublishedPackage, subpath: string, target: unknown): Finding[] => {
  if (typeof target === "string")
    return existsSync(join(installed(pkg), target)) ? [] : [finding(pkg, "exports", subpath, `${target} is not shipped`)]
  if (typeof target !== "object" || target === null) return [finding(pkg, "exports", subpath, "an invalid target")]
  const conditions = Object.keys(target)
  const found: Finding[] = []
  const unknown = conditions.filter((condition) => !CONDITIONS.includes(condition))
  if (unknown.length > 0) found.push(finding(pkg, "exports", subpath, `conditions ${unknown.join(", ")} published`))
  if (conditions.includes("types") && conditions[0] !== "types")
    found.push(finding(pkg, "exports", subpath, '"types" is not the first condition'))
  for (const value of Object.values(target)) found.push(...targetFindings(pkg, subpath, value))
  return found
}

const exportsFindings = (pkg: PublishedPackage): Finding[] => {
  const exports = manifest(pkg).exports ?? {}
  const actual = Object.keys(exports).sort()
  const expected = exportedSubpaths(pkg)
  const found: Finding[] = []
  for (const subpath of actual.filter((name) => !expected.includes(name)))
    found.push(finding(pkg, "exports", undefined, `${subpath} is exported but not a public entry`))
  for (const subpath of expected.filter((name) => !actual.includes(name)))
    found.push(finding(pkg, "exports", undefined, `the entry ${subpath} is not exported`))
  for (const [subpath, target] of Object.entries(exports)) found.push(...targetFindings(pkg, subpath, target))
  return found
}

/** `@internal` declarations must be stripped from every published declaration file (`stripInternal`). */
const internalFindings = (pkg: PublishedPackage): Finding[] => {
  const dist = join(installed(pkg), "dist")
  return readdirSync(dist)
    .filter((file) => file.endsWith(".d.mts") && readFileSync(join(dist, file), "utf8").includes("@internal"))
    .map((file) => ({ ...finding(pkg, "internal", undefined, `dist/${file} keeps @internal declarations`), mode: "enforce" }))
}

/** `files` of the packed manifest. */
const listedFiles = (pkg: PublishedPackage): readonly string[] =>
  (JSON.parse(readFileSync(join(installed(pkg), "package.json"), "utf8")) as { files?: string[] }).files ?? []

/** A `NOTICE` listed in `files` is shipped and not empty; the package's `notShipped` files are not shipped. */
const fileFindings = (pkg: PublishedPackage): Finding[] => {
  const dir = installed(pkg)
  const found: Finding[] = []
  if (listedFiles(pkg).includes("NOTICE")) {
    const notice = join(dir, "NOTICE")
    if (!existsSync(notice)) found.push(finding(pkg, "files", undefined, "NOTICE is listed in files but not shipped"))
    else if (readFileSync(notice, "utf8").trim() === "") found.push(finding(pkg, "files", undefined, "NOTICE is empty"))
  }
  for (const file of pkg.notShipped ?? [])
    if (existsSync(join(dir, file))) found.push(finding(pkg, "files", undefined, `${file} is shipped`))
  return found
}

/** Every package check of every package. */
export const packageChecks = async (): Promise<Finding[]> => {
  const found: Finding[] = []
  for (const pkg of PACKAGES) {
    found.push(
      ...(await publintFindings(pkg)),
      ...attwFindings(pkg),
      ...exportsFindings(pkg),
      ...internalFindings(pkg),
      ...fileFindings(pkg),
    )
  }
  return found
}
