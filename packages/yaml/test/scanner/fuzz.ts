// The event parser's fuzz: generated and mutated YAML (the package's generator, `test/fuzz-inputs.ts`, seeded with
// the YAML test suite) and random character soup. Every input either produces a well-formed event stream (one
// stream, balanced collections and documents, spans inside the text) or throws a `YamlSyntaxError` with a valid
// span; nothing else is thrown.
//   node --conditions=source test/scanner/fuzz.ts [iterations] [seed]

import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  DOCUMENT_END_EVENT,
  DOCUMENT_START_EVENT,
  MAPPING_END_EVENT,
  MAPPING_START_EVENT,
  SEQUENCE_END_EVENT,
  SEQUENCE_START_EVENT,
  STREAM_END_EVENT,
} from "../../src/scanner/event-state.ts"
import { YamlSyntaxError } from "../../src/scanner/error.ts"
import { createParser, nextEvent } from "../../src/scanner/parser.ts"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { generated, mutated, random } from "../fuzz-inputs.ts"

const SOUP = " \t\n\r-?:,[]{}#&*!|>'\"%@`.0aZ\\ \u0085﻿"

/** Random characters from YAML's indicator alphabet. */
const soup = (next: () => number): string => {
  let text = ""
  const length = Math.floor(next() * 80)
  for (let i = 0; i < length; i++) text += SOUP[Math.floor(next() * SOUP.length)]
  return text
}

const OPENS = new Set([DOCUMENT_START_EVENT, SEQUENCE_START_EVENT, MAPPING_START_EVENT])
const CLOSES = new Set([DOCUMENT_END_EVENT, SEQUENCE_END_EVENT, MAPPING_END_EVENT])

/** What is wrong with the events of `text`, or undefined: a non-syntax throw, a bad span, unbalanced events. */
export const check = (text: string): string | undefined => {
  const p = createParser(text)
  const open: number[] = []
  let last = 0
  try {
    for (let kind = nextEvent(p); kind !== 0; kind = nextEvent(p)) {
      if (p.start < 0 || p.end < p.start || p.end > text.length) return `bad span ${p.start}-${p.end}`
      if (OPENS.has(kind)) open.push(kind)
      else if (CLOSES.has(kind) && open.pop() !== kind - 1) return `unbalanced end ${kind}`
      last = kind
    }
  } catch (error) {
    if (!(error instanceof YamlSyntaxError)) return `threw ${String(error)}`
    const { span } = error
    const valid = span.start >= 0 && span.end <= text.length && span.line >= 1 && span.column >= 1
    return valid ? undefined : "bad error span"
  }
  return last === STREAM_END_EVENT && open.length === 0 ? undefined : "stream not closed"
}

const listFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    const stat = statSync(path, { throwIfNoEntry: false })
    if (stat === undefined) return []
    if (stat.isDirectory()) return listFiles(path)
    return name === "in.yaml" ? [path] : []
  })

export const seedTexts = (): string[] => listFiles(YAML_TEST_SUITE).map((file) => readFileSync(file, "utf8"))

const input = (next: () => number, seeds: readonly string[]): string => {
  const roll = next()
  if (roll < 0.4) return generated(next)
  if (roll < 0.8) return mutated(next, seeds[Math.floor(next() * seeds.length)] ?? "")
  return soup(next)
}

/** `iterations` inputs from `seed`: each failing input with its problem. */
export const fuzz = (iterations: number, seed: number, seeds: readonly string[]): string[] => {
  const next = random(seed)
  const failures: string[] = []
  for (let i = 0; i < iterations; i++) {
    const text = input(next, seeds)
    const problem = check(text)
    if (problem !== undefined) failures.push(`${JSON.stringify(text)}: ${problem}`)
  }
  return failures
}

if (import.meta.main) {
  const iterations = Number(process.argv[2] ?? 100_000)
  const started = performance.now()
  const failures = fuzz(iterations, Number(process.argv[3] ?? 1), seedTexts())
  for (const failure of failures.slice(0, 20)) console.log(failure.slice(0, 400))
  const seconds = ((performance.now() - started) / 1000).toFixed(1)
  console.log(`${iterations} inputs, ${failures.length} failures (${seconds} s)`)
}
