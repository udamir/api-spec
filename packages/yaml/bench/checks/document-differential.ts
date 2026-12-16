// The differential of `parseDocument`'s JSON model against aspec's CLI's strict parse (the tests' adapter and oracle,
// `../../test/document/cli.ts`): findings (rule,
// template, range, related ranges), value and ranges by pointer must be identical on the CLI's test fixtures, the
// corpora, the YAML test suite and fuzzed inputs; each difference is printed with its input and counted by source and
// cause (`cause`: the listed causes; anything else is "unexplained"). The counts are written to
// `results/document-differential.json`.
//   node --conditions=source checks/document-differential.ts [fuzz-iterations] [seed]   (`pnpm document:differential`)

import { inputs } from "../../test/document/cli-differential-inputs.ts"
import {
  commentsViaDocument,
  difference,
  loadCli,
  loadCliComments,
  viaDocument,
  type Parsed,
} from "../../test/document/cli.ts"
import { causeRows, totals, writeResult } from "../lib/results.ts"

const outcome = (read: (text: string) => Parsed, text: string): Parsed | string => {
  try {
    return read(text)
  } catch (error) {
    return `throws ${(error as Error).name}: ${(error as Error).message.split("\n")[0] ?? ""}`
  }
}

/** Where the comments differ, on texts the CLI reads without a syntax error. */
const commentDifference = (text: string, theirs: Parsed, cli: (text: string) => unknown): string | undefined => {
  if (theirs.findings.some((finding) => finding.rule === "IN-001" || finding.rule === "IN-004")) return undefined
  const a = JSON.stringify(commentsViaDocument(text))
  const b = JSON.stringify(cli(text))
  return a === b ? undefined : `comments: ${a.slice(0, 300)} vs ${b.slice(0, 300)}`
}

const syntax = (parsed: Parsed): boolean => parsed.findings.some((finding) => finding.template === "syntax")
const templates = (parsed: Parsed): string => parsed.findings.map((finding) => finding.template).join(",")

/** The listed cause of a difference, or "unexplained". */
const cause = (text: string, ours: Parsed, theirs: Parsed, diff: string): string => {
  if (/\r(?!\n)/.test(text)) return "a lone carriage return: a line break in YAML 1.2, not in yaml 2"
  if (diff.startsWith("comments")) return "comment placement on exotic layouts (flow collections, commented-out blocks)"
  if (syntax(ours) && syntax(theirs)) return "a syntax error: yaml recovers and reports its own positions and count"
  if (syntax(ours) && templates(theirs) === "multiple-documents")
    return "yaml reads past an error into a second document"
  if (syntax(ours)) return "invalid YAML 1.2 that yaml 2 accepts (directives, indentation, tags)"
  if (syntax(theirs)) return "valid YAML 1.2 that yaml 2 rejects (a byte order mark, tabs, a flow end below its block)"
  if (templates(ours) === "multiple-documents") return "a syntax error in the second document"
  if (templates(ours).includes("complex-key")) return "a compact mapping in an explicit key starts at its `:` in yaml"
  if (/^[ \t-]*:/m.test(text)) return "an empty implicit key (`: v`) in a block mapping: yaml's position for it"
  if (text.slice(1).includes("\uFEFF")) return "a byte order mark inside the stream: content in YAML 1.2"
  if (/%YAML 1\.1/.test(text)) return "YAML 1.1 timestamps: Date objects in yaml, read as null by the CLI"
  if (/[|>][-+0-9]*\s*$/m.test(text))
    return "trailing blank lines of a block scalar at the end: yaml 2 departs from the suite"
  return "unexplained"
}

const main = async (): Promise<void> => {
  const cli = await loadCli()
  const cliComments = await loadCliComments()
  const iterations = Number(process.argv[2] ?? 20_000)
  const seed = Number(process.argv[3] ?? 1)
  const counts = new Map<string, number>()
  const sources = new Map<string, number>()
  let total = 0
  let differing = 0
  for (const [name, text] of inputs(iterations, seed)) {
    total++
    const source = name.split(":")[0] ?? ""
    sources.set(source, (sources.get(source) ?? 0) + 1)
    const ours = outcome(viaDocument, text)
    const theirs = outcome(cli, text)
    const diff =
      typeof ours === "string" || typeof theirs === "string"
        ? ours === theirs
          ? undefined
          : `outcome: ${typeof ours === "string" ? ours : "parsed"} vs ${typeof theirs === "string" ? theirs : "parsed"}`
        : (difference(ours, theirs) ?? commentDifference(text, theirs, cliComments))
    if (diff === undefined) continue
    differing++
    const reason =
      typeof ours === "string" || typeof theirs === "string" ? "unexplained" : cause(text, ours, theirs, diff)
    const kind = `${source}\t${reason}`
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
    process.stdout.write(
      `${name} ${JSON.stringify(text.length > 300 ? text.slice(0, 300) : text)}\n  ${diff.slice(0, 600)}\n`,
    )
  }
  process.stdout.write(`\n${differing} of ${total} inputs differ\n`)
  writeResult("document-differential", {
    iterations,
    seed,
    inputs: totals(sources),
    differing,
    causes: causeRows(counts),
  })
}

await main()
