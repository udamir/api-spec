// The parsers of the conformance check (`checks/conformance.ts`) and its depth probe (`checks/depth-probe.ts`), each as the
// YAML test suite sees it: its data, and whether it reported an error.

import { createRequire } from "node:module"
import { parse as parseData, YamlSyntaxError } from "@api-spec/yaml"
import type { Outcome } from "./yaml-suite.ts"

const require = createRequire(import.meta.url)
const jsYaml = require("js-yaml") as { load: (text: string) => unknown }
const yaml = require("yaml") as { parse: (text: string) => unknown }
const stoplight = require("@stoplight/yaml") as {
  parseWithPointers: (text: string, options: object) => { data: unknown; diagnostics: { severity: number }[] }
}

/** The root `parse`: plain objects, `Map`s where a key is a collection; a `YamlSyntaxError` is an error. */
const rootParse = (text: string): Outcome => {
  try {
    let documents: unknown[]
    try {
      documents = parseData(text, { all: true })
    } catch (error) {
      if (!(error instanceof YamlSyntaxError) || error.code !== "complex-key") throw error
      documents = parseData(text, { all: true, maps: true })
    }
    return { data: documents.length === 1 ? documents[0] : documents, error: false }
  } catch (error) {
    if (error instanceof YamlSyntaxError) return { error: true }
    throw error
  }
}

/** Each parser as the suite sees it: its data, and whether it reported an error (a throw counts as one). */
const RUNS: Record<string, (text: string) => Outcome> = {
  "@api-spec/yaml parse": rootParse,
  "@stoplight/yaml": (text) => {
    const result = stoplight.parseWithPointers(text, { mergeKeys: true, ignoreDuplicateKeys: false, json: true })
    return { data: result.data, error: result.diagnostics.some((d) => d.severity === 0) }
  },
  "js-yaml": (text) => ({ data: jsYaml.load(text), error: false }),
  "yaml (eemeli)": (text) => ({ data: yaml.parse(text), error: false }),
}

export { RUNS }
