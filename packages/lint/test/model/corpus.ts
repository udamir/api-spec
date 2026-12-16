// Corpus support: the documents of ASPEC_LINT_CORPUS and of selected ASPEC_LINT_TEST_CORPUS suites (every suite with
// ASPEC_LINT_FULL=1), parsed once.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { parseYaml } from "../../src/parse/index.ts"
import { TEST_CORPUS } from "../support/siblings.ts"

export { TEST_CORPUS }

export const CORPUS =
  process.env["ASPEC_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
export const FULL = process.env["ASPEC_LINT_FULL"] === "1"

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
    const data: unknown = path.endsWith(".json") ? JSON.parse(text) : parseYaml(text, path).data
    return { name: relative(root, path), data, bytes: text.length }
  } catch {
    return undefined
  }
}

/** Every parseable corpus document (ASPEC_LINT_CORPUS, and the test-corpus suites), sorted by path. */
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
