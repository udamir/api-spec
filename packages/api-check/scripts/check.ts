// The compatibility suite (design chapter 16 §16.4.8, stage TF): packs both packages, then API reports, package checks,
// type tests and the consumer fixture. Exits 1 when a check of an `enforce` entry fails; findings of `report` entries
// are printed only. `--update` accepts the current API reports and consumer output (review the diff before
// committing: a removed or changed member of an enforced entry needs a major version).
//
//   node scripts/check.ts            # after `pnpm -r build` (or the packages' `pnpm build`)
//   node scripts/check.ts --update

import type { Mode } from "../entries.ts"
import { consumerFixtures } from "./consumer.ts"
import { pack } from "./pack.ts"
import { packageChecks } from "./package.ts"
import { apiReports } from "./report.ts"
import { typeTests } from "./types.ts"

interface Line {
  readonly mode: Mode
  readonly ok: boolean
  readonly text: string
}

const update = process.argv.includes("--update")

const reportLines = (): Line[] =>
  apiReports(update).flatMap((outcome) => {
    const name = `${outcome.pkg}${outcome.entry.subpath.slice(1)}`
    const notes = [
      outcome.forgotten.length === 0 ? "" : `${outcome.forgotten.length} unexported types reachable`,
      outcome.undocumented.length === 0 ? "" : `${outcome.undocumented.length} undocumented`,
    ].filter((note) => note !== "")
    const lines: Line[] = [
      {
        mode: outcome.entry.mode,
        ok: !outcome.changed,
        text: `api report ${name}${outcome.changed ? ": differs from reports/ (review, then --update)" : ""}${notes.length === 0 ? "" : ` (${notes.join(", ")})`}`,
      },
    ]
    for (const error of outcome.errors)
      lines.push({ mode: outcome.entry.mode, ok: false, text: `api report ${name}: ${error}` })
    return lines
  })

const packageLines = async (): Promise<Line[]> => {
  const findings = await packageChecks()
  if (findings.length === 0) return [{ mode: "enforce", ok: true, text: "package checks (publint, attw, exports, @internal, notice files)" }]
  return findings.map((finding) => ({
    mode: finding.mode,
    ok: false,
    text: `${finding.check} ${finding.pkg}${finding.subpath === undefined ? "" : ` ${finding.subpath}`}: ${finding.message}`,
  }))
}

const typeLines = (): Line[] =>
  typeTests().map((outcome) => ({
    mode: "enforce",
    ok: outcome.ok,
    text: `type tests ${outcome.name}${outcome.ok ? "" : `\n${outcome.output}`}`,
  }))

const consumerLines = (): Line[] =>
  consumerFixtures(update).map((outcome) => ({
    mode: outcome.mode,
    ok: outcome.ok,
    text: `consumer ${outcome.name}${outcome.ok ? "" : `\n${outcome.output}`}`,
  }))

const mark = (line: Line): string => {
  if (line.ok) return "ok  "
  return line.mode === "enforce" ? "FAIL" : "note"
}

pack()
const lines = [...reportLines(), ...(await packageLines()), ...typeLines(), ...consumerLines()]
for (const line of lines) process.stdout.write(`${mark(line)} ${line.text}\n`)
const failed = lines.filter((line) => !line.ok && line.mode === "enforce").length
const noted = lines.filter((line) => !line.ok && line.mode === "report").length
process.stdout.write(`\n${failed} enforced failures, ${noted} report-only notes${update ? " (reports updated)" : ""}\n`)
process.exitCode = failed === 0 ? 0 : 1
