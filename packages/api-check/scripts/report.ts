// API reports (design chapter 16 §16.4.8, "Public-API snapshot"): API Extractor reads each entry's published declaration
// file from the packed package and writes its report; the checked-in report under `reports/<package>/<entry>.api.md` is
// the reviewed surface. A difference fails an `enforce` entry and is printed for a `report` entry; `--update` accepts
// the current reports. API Extractor's "forgotten export" messages are the leaks: types reachable through the entry's
// signatures that the entry does not export.
//
// API Extractor analyses declaration files with the TypeScript compiler it bundles (6.0), so it works whatever compiler
// emitted them; TypeScript 7 emits the same declaration syntax.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Extractor, ExtractorConfig, ExtractorLogLevel, type ExtractorMessage } from "@microsoft/api-extractor"
import { PACKAGES, type Entry, type PublishedPackage } from "../entries.ts"
import { installed, MODULES, ROOT, WORK } from "./pack.ts"

export interface ReportOutcome {
  readonly pkg: string
  readonly entry: Entry
  /** The report differs from the checked-in one (or none is checked in). */
  readonly changed: boolean
  /** Types reachable through the entry's signatures that it does not export. */
  readonly forgotten: readonly string[]
  /** Compiler errors API Extractor met in the declaration files. */
  readonly errors: readonly string[]
  /** Declarations and members without a documentation comment. */
  readonly undocumented: readonly string[]
}

interface Messages {
  readonly errors: string[]
  readonly undocumented: string[]
}

const reportsDir = (pkg: PublishedPackage): string => join(ROOT, "reports", pkg.short)

const COMPILER_OPTIONS = {
  target: "es2023",
  lib: ["es2023"],
  module: "nodenext",
  moduleResolution: "nodenext",
  types: ["node"],
  typeRoots: [join(MODULES, "@types")],
  strict: true,
  skipLibCheck: false,
}

const configFor = (pkg: PublishedPackage, entry: Entry, types: string): ExtractorConfig =>
  ExtractorConfig.prepare({
    configObject: {
      projectFolder: installed(pkg),
      mainEntryPointFilePath: join(installed(pkg), types),
      compiler: { overrideTsconfig: { compilerOptions: COMPILER_OPTIONS, files: [join(installed(pkg), types)] } },
      apiReport: {
        enabled: true,
        reportFileName: entry.report,
        reportFolder: join(WORK, "reports", pkg.short),
        reportTempFolder: join(WORK, "reports-temp", pkg.short),
      },
      docModel: { enabled: false },
      dtsRollup: { enabled: false },
      tsdocMetadata: { enabled: false },
      newlineKind: "lf",
      messages: {
        compilerMessageReporting: { default: { logLevel: ExtractorLogLevel.Warning } },
        extractorMessageReporting: {
          default: { logLevel: ExtractorLogLevel.Warning, addToApiReportFile: true },
          "ae-missing-release-tag": { logLevel: ExtractorLogLevel.None, addToApiReportFile: false },
          // counted (`undocumented`), not written: their file positions name hashed chunks
          "ae-undocumented": { logLevel: ExtractorLogLevel.Warning, addToApiReportFile: false },
        },
        tsdocMessageReporting: { default: { logLevel: ExtractorLogLevel.None, addToApiReportFile: false } },
      },
    },
    configObjectFullPath: undefined,
    packageJsonFullPath: join(installed(pkg), "package.json"),
  })

const UNDOCUMENTED = /Missing documentation for "([^"]+)"/

/** Runs API Extractor on one entry; returns the compiler errors and the undocumented names it met. */
const extract = (pkg: PublishedPackage, entry: Entry, types: string): Messages => {
  const found: Messages = { errors: [], undocumented: [] }
  const messageCallback = (message: ExtractorMessage): void => {
    message.handled = true
    const name = UNDOCUMENTED.exec(message.text)?.[1]
    if (message.messageId === "ae-undocumented" && name !== undefined) found.undocumented.push(name)
    else if (message.category === "Compiler" && message.logLevel === "error") found.errors.push(message.text)
  }
  Extractor.invoke(configFor(pkg, entry, types), { localBuild: true, messageCallback, showVerboseMessages: false })
  return found
}

/** A report without the build's chunk names (`standalone-Cfx-LMlU.d.mts:7:3`), which change with any content. */
export const normalize = (report: string): string =>
  report.replaceAll(/([\w.-]+)-[\w-]{8}\.d\.mts(:\d+:\d+)?/g, "$1-<chunk>.d.mts")

const FORGOTTEN = /\(ae-forgotten-export\) The symbol "([^"]+)"/g

/** The forgotten exports API Extractor wrote into a report. */
export const forgottenIn = (report: string): string[] =>
  [...new Set([...report.matchAll(FORGOTTEN)].map((match) => match[1] ?? ""))].sort()

const reportFile = (dir: string, entry: Entry): string => join(dir, `${entry.report}.api.md`)

const differs = (current: string, accepted: string): boolean =>
  !existsSync(accepted) || current !== readFileSync(accepted, "utf8")

/** Writes every entry's report and compares it with the checked-in one; `update` accepts the current reports. */
export const apiReports = (update: boolean): ReportOutcome[] => {
  const outcomes: ReportOutcome[] = []
  for (const pkg of PACKAGES) {
    mkdirSync(reportsDir(pkg), { recursive: true })
    for (const entry of pkg.entries) {
      if (entry.types === undefined) continue
      const { errors, undocumented } = extract(pkg, entry, entry.types)
      const current = normalize(readFileSync(reportFile(join(WORK, "reports-temp", pkg.short), entry), "utf8"))
      const accepted = reportFile(reportsDir(pkg), entry)
      const changed = differs(current, accepted)
      if (changed && update) writeFileSync(accepted, current)
      const forgotten = forgottenIn(current)
      outcomes.push({ pkg: pkg.name, entry, changed: changed && !update, forgotten, errors, undocumented })
    }
  }
  return outcomes
}
