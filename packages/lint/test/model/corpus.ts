// Corpus support: the documents of FAST_LINT_CORPUS and of selected FAST_LINT_TEST_CORPUS suites (every suite with
// FAST_LINT_FULL=1), parsed once.

import { parse } from "@stoplight/yaml"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

export const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
export const TEST_CORPUS =
  process.env["FAST_LINT_TEST_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus"
export const FULL = process.env["FAST_LINT_FULL"] === "1"

/** Suites of the test corpus that hold whole API documents. */
const SUITES = [
  "learn-openapis-examples",
  "asyncapi-spec-2.6.0",
  "asyncapi-spec-3.0.0",
  "asyncapi-spec-3.1.0",
  "oas-3.1-dev-tests",
  "oas-3.2-dev-tests",
  "mermade-openapi3-examples",
  "arazzo-examples",
  "readme-oas-examples",
]

const DOCUMENT = /\.(json|ya?ml)$/

const walk = (dir: string, out: string[]): void => {
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const path = join(dir, name)
    const stat = statSync(path, { throwIfNoEntry: false })
    if (stat?.isDirectory() === true) walk(path, out)
    else if (stat?.isFile() === true && DOCUMENT.test(name)) out.push(path)
  }
}

export interface CorpusDocument {
  readonly name: string
  readonly data: unknown
  readonly bytes: number
}

const load = (root: string, path: string): CorpusDocument | undefined => {
  const text = readFileSync(path, "utf8")
  try {
    const data: unknown = path.endsWith(".json") ? JSON.parse(text) : parse(text)
    return { name: relative(root, path), data, bytes: text.length }
  } catch {
    return undefined
  }
}

/** Every parseable corpus document (FAST_LINT_CORPUS, and the test-corpus suites), sorted by path. */
export const corpusDocuments = (): CorpusDocument[] => {
  const files: [string, string][] = []
  if (existsSync(CORPUS)) {
    const list: string[] = []
    walk(CORPUS, list)
    files.push(...list.map((path): [string, string] => [CORPUS, path]))
  }
  if (existsSync(TEST_CORPUS)) {
    const roots = FULL ? readdirSync(TEST_CORPUS).sort() : SUITES
    for (const suite of roots) {
      const dir = join(TEST_CORPUS, suite)
      if (!existsSync(dir) || !statSync(dir).isDirectory()) continue
      const list: string[] = []
      walk(dir, list)
      files.push(...list.map((path): [string, string] => [TEST_CORPUS, path]))
    }
  }
  return files.map(([root, path]) => load(root, path)).filter((doc): doc is CorpusDocument => doc !== undefined)
}

export const corpusAvailable = (): boolean => existsSync(CORPUS) || existsSync(TEST_CORPUS)
