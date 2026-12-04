// Spectral's resolver as the differential tests' oracle, with deterministic file reads.
//
// `createHttpAndFileResolver()` reads files with `fs.readFile`, and json-ref-resolver's result depends on the order in
// which those reads complete: with references that reach one file along several paths (a file that refers back to
// the entry, a schema reached from two operations), a reference whose target is still being resolved is left as a
// `$ref` instead of being inlined. On an idle machine reads complete in request order and the result is stable; under
// load (the full test suite, workers in parallel) they complete in any order, and Spectral's resolved tree changes
// from run to run (measured on `packages/resolver/test/fixtures/split`: with reads delayed at random, 18 of 40 runs
// leave `owner.properties.error` a `$ref`; without delay 0 of 40). This resolver reads files synchronously, so reads
// complete in request order whatever the load: Spectral's result on an idle machine, every time.

import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import type * as RefResolver from "@stoplight/spectral-ref-resolver"

const require = createRequire(import.meta.url)
const { Resolver } = require("@stoplight/spectral-ref-resolver") as typeof RefResolver
const { createResolveHttp } = require(
  require.resolve("@stoplight/json-ref-readers", { paths: [require.resolve("@stoplight/spectral-ref-resolver")] }),
) as { createResolveHttp: (options: object) => (ref: Ref) => Promise<string> }
const { DEFAULT_REQUEST_OPTIONS } = require(
  require.resolve("@stoplight/spectral-runtime", { paths: [require.resolve("@stoplight/spectral-ref-resolver")] }),
) as { DEFAULT_REQUEST_OPTIONS: object }

interface Ref {
  href(): string
}

const readNow = (ref: Ref): Promise<string> => {
  try {
    return Promise.resolve(readFileSync(ref.href(), "utf8"))
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)))
  }
}

/** `createHttpAndFileResolver()` of `@stoplight/spectral-ref-resolver` 1.0.5, files read in request order. */
export const createDeterministicResolver = (): RefResolver.Resolver => {
  const resolveHttp = createResolveHttp({ ...DEFAULT_REQUEST_OPTIONS })
  return new Resolver({
    resolvers: { https: { resolve: resolveHttp }, http: { resolve: resolveHttp }, file: { resolve: readNow } },
  })
}
