// The OpenLint conformance suite (packages/fast-lint/test/fixtures/openlint, 254 cases) through the loader, the compat
// module hook and the engine: every case must give Spectral 6.17.1's recorded outcome (results in content and order,
// or the rejection of the ruleset), except the differences listed in KNOWN with their cause.

import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { loadRuleset } from "../../src/config/index.ts"
import {
  comparable,
  difference,
  FIXTURES,
  lintText,
  loadSuite,
  materialize,
  removeDirectory,
  type Fixture,
} from "./support/fixtures.ts"
import { readFileSync } from "node:fs"

const SUITE = join(FIXTURES, "openlint")

/** Cases whose outcome differs from Spectral's, with the cause. */
const KNOWN: Readonly<Record<string, string>> = {}

const run = async (fixture: Fixture): Promise<string | undefined> => {
  const base = materialize(fixture.documents)
  try {
    const rulesetFile = join(base, String(fixture.ruleset["file"]))
    let loaded
    try {
      loaded = await loadRuleset(rulesetFile)
    } catch (error) {
      if (fixture.spectral.results !== undefined) return `rejected: ${(error as Error).message}`
      const text = errorText(error, base)
      messages.push({
        id: fixture.id,
        same: text === fixture.spectral.error,
        text,
        spectral: String(fixture.spectral.error),
      })
      return undefined
    }
    const source = join(base, fixture.entry)
    let results
    try {
      results = await lintText(loaded, readFileSync(source, "utf8"), source, { root: base })
    } catch (error) {
      return fixture.spectral.results === undefined ? undefined : `lint failed: ${(error as Error).message}`
    }
    if (fixture.spectral.results === undefined) return "accepted a ruleset Spectral rejects"
    return difference(comparable(results, base), fixture.spectral.results)
  } finally {
    removeDirectory(base)
  }
}

const outcomes: { id: string; difference: string | undefined }[] = []
const messages: { id: string; same: boolean; text: string; spectral: string }[] = []

const firstLine = (text: string): string => text.split("\n").find((line) => line.trim() !== "") ?? ""

/** The converter's `errorText`: the first line of the message, then the messages of an AggregateError's errors. */
const errorText = (error: unknown, base: string): string => {
  const message = firstLine(error instanceof Error ? error.message : String(error))
  const inner = error instanceof AggregateError ? error.errors.map((e: unknown) => errorText(e, base)) : []
  return [message, ...inner]
    .filter((m) => m !== "")
    .join("; ")
    .split(base)
    .join("")
}

describe("OpenLint conformance", () => {
  for (const fixture of loadSuite(SUITE)) {
    it(fixture.id, async () => {
      const diff = await run(fixture)
      outcomes.push({ id: fixture.id, difference: diff })
      if (diff !== undefined && process.env["SHOW"] !== undefined) console.log(`DIFF ${fixture.id}: ${diff}`)
      if (KNOWN[fixture.id] === undefined) expect(diff).toBeUndefined()
      else expect(diff).toBeDefined()
    })
  }
  afterAll(() => {
    const passed = outcomes.filter((outcome) => outcome.difference === undefined).length
    const same = messages.filter((message) => message.same).length
    console.log(
      `OpenLint: ${passed}/${outcomes.length} equal to Spectral 6.17.1; rejection messages ${same}/${messages.length}`,
    )
    if (process.env["SHOW"] !== undefined)
      for (const message of messages.filter((m) => !m.same))
        console.log(`MSG ${message.id}: ${message.text} | ${message.spectral}`)
  })
})
