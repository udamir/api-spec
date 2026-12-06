// The differential of `parseDocument`'s JSON model against aspec's CLI's strict parse (`cli.ts`): findings (rule,
// template, range, related ranges), value and ranges by pointer must be identical on the CLI's test fixtures, the
// corpora, the YAML test suite and fuzzed inputs; each difference is printed with its input and counted by kind.
//   node --conditions=source test/document/cli-differential.ts [fuzz-iterations] [seed]

import { commentsViaDocument, difference, loadCli, loadCliComments, viaDocument, type Parsed } from "./cli.ts"
import { inputs } from "./cli-differential-inputs.ts"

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

const main = async (): Promise<void> => {
  const cli = await loadCli()
  const cliComments = await loadCliComments()
  const iterations = Number(process.argv[2] ?? 20_000)
  const seed = Number(process.argv[3] ?? 1)
  const counts = new Map<string, number>()
  let total = 0
  let differing = 0
  for (const [name, text] of inputs(iterations, seed)) {
    total++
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
    const kind = `${name.split(":")[0]} ${diff.split(":")[0]}`
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
    process.stdout.write(
      `${name} ${JSON.stringify(text.length > 300 ? text.slice(0, 300) : text)}\n  ${diff.slice(0, 600)}\n`,
    )
  }
  process.stdout.write(`\n${differing} of ${total} inputs differ\n`)
  for (const [kind, count] of [...counts].sort((a, b) => a[0].localeCompare(b[0])))
    process.stdout.write(`  ${kind}: ${count}\n`)
}

await main()
