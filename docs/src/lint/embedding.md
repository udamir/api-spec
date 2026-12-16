# Embedding

`@api-spec/lint/embed` lints a document your program has already parsed, without Node APIs: in a browser, a web worker or any JavaScript runtime. The [demo](/demo) runs on it. The full API is in the [library reference](/lint/reference/library#api-speclintembed).

```bash
pnpm add @api-spec/lint @api-spec/yaml
```

## Lint parsed data

`lintDocument` takes a host document, the parsed data with optional positions, and a preset name:

```ts
import { lintDocument } from "@api-spec/lint/embed"

const report = await lintDocument({ data: document, source: "openapi.yaml" }, { ruleset: "aspec:recommended" })
for (const result of report.results) console.log(result.code, result.pointer, result.message)
```

Every result has a JSON Pointer (`pointer`) into the data. The report also gives the results by pointer (`byPointer`), the document's operations (`operations`) and a summary per operation, per severity and per rule (`summary`), for an overview or a sidebar.

The ruleset is a native preset's name (`aspec:spec`, `aspec:recommended`, `aspec:all`, `aspec:security`) or a ruleset `loadRuleset` of `@api-spec/lint` loaded. Embedding reads no files: `$ref`s to other documents are reported as unresolved, so pass a bundled document.

## Positions

Without positions every result is at line 0, column 0 and carries its pointer only. To place results in the text, give `locate(path, closest)`: the location of the node at a path, or, with `closest`, of the deepest node on that path that exists. With `@api-spec/yaml`, which reads YAML and JSON text:

```ts
import { lintDocument, type HostDocument, type JsonPath, type Location } from "@api-spec/lint/embed"
import { parseDocument } from "@api-spec/yaml"

export const hostDocument = (text: string, source: string): HostDocument => {
  const document = parseDocument(text, { merge: true, duplicateKeys: "last" })
  const existing = (path: JsonPath): JsonPath | undefined => {
    for (let length = path.length; length >= 0; length--)
      if (document.locate(path.slice(0, length)) !== undefined) return path.slice(0, length)
    return undefined
  }
  const locate = (path: JsonPath, closest: boolean): Location | undefined => {
    const found = closest ? existing(path) : path
    const span = found === undefined ? undefined : document.locate(found)
    if (span === undefined) return undefined
    return {
      source,
      range: {
        start: { line: span.line - 1, character: span.column - 1 },
        end: { line: span.endLine - 1, character: span.endColumn - 1 },
      },
    }
  }
  return { data: document.data, source, locate }
}

const report = await lintDocument(hostDocument(text, "openapi.yaml"))
```

Lines and characters of a range are 0-based. `diagnostics` adds the parser's own problems (YAML syntax errors, duplicate keys) to the results, `keyOrder` gives the source order of keys for rules that check it, and `directives` passes suppressions the host found in comments.

## One operation

`lintOperation(input, pointer)` gives the results of one operation: those under it and under the definitions it references. Pass the results of a full lint as `results` to skip a second run:

```ts
import { lintDocument, lintOperation } from "@api-spec/lint/embed"

const full = await lintDocument(host)
const view = await lintOperation(host, "/paths/~1pets/get", { results: full.results })
console.log(view.counts.total, view.pointers)
```

## Cancel a run

Pass an `AbortSignal` as `signal`: the run yields to the event loop between stages and rejects once aborted, so an editor can drop a run that a newer edit made stale.
