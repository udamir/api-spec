# Using yaml

`@api-spec/yaml` reads and writes YAML: plain data, documents with spans and comments, and edits that keep the comments of a file. This guide walks through the common tasks; every option is listed on the [reference page](/yaml/).

## Install

```bash
pnpm add @api-spec/yaml
```

The package is ESM, has no dependencies and no Node built-ins, so it also runs in browsers and workers.

## Parse YAML to data

`parse` reads one YAML document as plain data: mappings become objects, sequences arrays.

```ts
import { parse } from "@api-spec/yaml"

parse("openapi: 3.1.0\ninfo:\n  title: Pets\n  version: 1.0.0\npaths: {}\n")
// { openapi: '3.1.0', info: { title: 'Pets', version: '1.0.0' }, paths: {} }

parse("a: &x [1, 0x1F, yes]\nb: *x")
// { a: [1, 31, 'yes'], b: [1, 31, 'yes'] }: b is the same array as a
```

Scalars are typed by the YAML 1.2 core schema by default (`yes` stays a string). Options change how the text is read:

```ts
parse("enabled: yes\nport: 010", { schema: "yaml-1.1" }) // { enabled: true, port: 8 }
parse("a: 1\na: 2", { duplicateKeys: "last" })            // { a: 2 }
parse("--- 1\n--- 2\n", { all: true })                    // [1, 2]: every document of the stream
parse("? [a, b]\n: c\n1: d", { maps: true })              // Map(2) { ['a', 'b'] => 'c', 1 => 'd' }
```

- `schema`: `"core"` (default), `"json"`, `"failsafe"` (every scalar a string) or `"yaml-1.1"`.
- `duplicateKeys`: `"error"` (default), `"first"` or `"last"`.
- `merge`: `<<` merge keys (on with `"yaml-1.1"`).
- `maps: true`: mappings become `Map`s, so keys keep their type and can be collections.
- `all: true`: an array with the data of every document.

The input can also be the file's bytes (`Uint8Array`) in UTF-8, UTF-16 or UTF-32.

## Handle errors

`parse` throws a `YamlSyntaxError` at the first error. It has a stable `code` to branch on and the `span` of the offending text; the message ends with the line and column.

```ts
import { parse, YamlSyntaxError } from "@api-spec/yaml"

try {
  parse("a: 1\na: 2\n")
} catch (error) {
  if (!(error instanceof YamlSyntaxError)) throw error
  error.code    // 'duplicate-key'
  error.message // "the key 'a' is defined twice at line 2, column 1"
  error.span    // { start: 5, end: 6, line: 2, column: 1, endLine: 2, endColumn: 2 }
}
```

More examples of codes and messages:

```text
a: b: c              unexpected-indicator  mapping values are not allowed here at line 1, column 5
a: [1, 2\nb: 3       bad-indentation       a flow scalar's line must be indented more than its block at line 2, column 1
--- 1\n--- 2         extra-document        a second document (read every document with `all: true`) at line 2, column 1
```

`start` and `end` are offsets in UTF-16 code units (`end` exclusive); lines and columns start at 1. The [reference](/yaml/#reading-a-document) lists every code.

## Read a document with spans and comments

`parseDocument` never throws. It returns the data with all errors and warnings, and lets you find where any node is written, which is what an editor or a linter needs to point at a line.

```ts
import { parseDocument } from "@api-spec/yaml"

const text = `# Pet store
openapi: 3.1.0
info:
  title: Pets # shown in the portal
  version: 1.0.0
paths:
  /pets:
    get:
      responses:
        "200":
          description: OK
`
const doc = parseDocument(text, { comments: true })

doc.errors   // []
doc.warnings // []
doc.locate(["info", "title"])
// { start: 42, end: 46, line: 4, column: 10, endLine: 4, endColumn: 14 }
doc.locate(["paths", "/pets", "get", "responses", "200"], { key: true })
// { start: 136, end: 141, line: 10, column: 9, endLine: 10, endColumn: 14 }: the key "200"
doc.locate(["nope"]) // undefined
doc.comments
// [
//   { path: ['openapi'], placement: 'before', text: ' Pet store' },
//   { path: ['info', 'title'], placement: 'after', text: ' shown in the portal' }
// ]
```

- `locate(path)` gives the span of a node's value; `locate(path, { key: true })` the span of a member's key.
- `comments: true` collects every comment with the node it belongs to and its placement (`before`, `after`, or `key`).
- `tag(path)` gives the tag of a node. A tag the schema does not know is read as written and reported as a warning:

```ts
const tagged = parseDocument("schema: !ref ./pet.yaml\nn: !!str 12\n")
tagged.data                          // { schema: './pet.yaml', n: '12' }
tagged.warnings.map((w) => w.code)   // ['unknown-tag']
tagged.tag(["schema"])               // '!ref'
tagged.tag(["n"])                    // 'tag:yaml.org,2002:str'
```

Each error and warning is `{ code, message, span, related? }`. A duplicate key is an error by default, and a warning when you choose which value wins:

```ts
parseDocument("a: 1\na: 2\n", { duplicateKeys: "first" })
// data: { a: 1 }
// warnings: [{ code: 'duplicate-key', message: 'a key is defined twice in a mapping', span: { start: 5, end: 6, line: 2, column: 1, endLine: 2, endColumn: 2 }, related: [...] }]
```

`related` holds the earlier definitions. After a syntax error, `data` is `null`.

### JSON model mode

`jsonModel: true` reads a file as JSON data, the way the `aspec` command reads its files: what JSON cannot hold becomes a warning instead of passing through silently, and merge-conflict marker lines are errors.

```ts
const json = parseDocument("base: &b {a: 1}\ncopy: *b\n1: one\nbig: .inf\n", { jsonModel: true })
json.data // { '1': 'one', base: { a: 1 }, copy: null, big: null }
json.warnings.map((w) => `${w.code} (${w.span.line}:${w.span.column})`)
// ['anchor (1:10)', 'alias (2:7)', 'non-string-key (3:1)', 'non-finite-number (4:6)']

parseDocument("a: 1\n<<<<<<< HEAD\nb: 2\n=======\nb: 3\n>>>>>>> other\n", { jsonModel: true })
// data: null, errors: conflict-marker at lines 2, 4 and 6
```

## Write YAML

`stringify` writes a value as a YAML document: block style, keys in their order, one final line break.

```ts
import { stringify } from "@api-spec/yaml"

const api = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1.0", description: "All pets.\nAnd their owners.\n" },
  paths: { "/pets/{id}": { get: { responses: { "200": { description: "A pet" } } } } },
  tags: [],
}
stringify(api)
```

```yaml
openapi: 3.1.0
info:
  title: Pets
  version: "1.0"
  description: |
    All pets.
    And their owners.
paths:
  /pets/{id}:
    get:
      responses:
        "200":
          description: A pet
tags: []
```

Strings that a YAML reader would take for something else (`"1.0"`, `"200"`, `yes`, dates) are quoted, so the output reads back as the same data in YAML 1.1 and 1.2 readers.

### Options

Options choose the style per kind of string, the indentation and the key order:

```ts
stringify({ on: "yes", version: "1.0", tags: [] }, { quote: "single" })
// 'on': 'yes'
// version: '1.0'
// tags: []

stringify(api, { indent: 4, string: "double", multiline: "folded" })
// openapi: "3.1.0"
// info:
//     title: "Pets"
//     version: "1.0"
//     description: >
//         All pets.
//
//         And their owners.
// ...
```

`keys` puts chosen keys first in every mapping; it is called with each mapping and its path:

```ts
stringify(
  { info: { version: "1", title: "Pets" }, openapi: "3.1.0" },
  { keys: (value, path) => (path.length === 0 ? ["openapi", "info"] : path[0] === "info" ? ["title", "version"] : []) },
)
// openapi: 3.1.0
// info:
//   title: Pets
//   version: "1"
```

`comments` writes comments as `parseDocument` reads them, so a file read with comments can be written back with them:

```ts
const read = parseDocument("# Pet store\nopenapi: 3.1.0\ninfo:\n  title: Pets # shown in the portal\n", { comments: true })
stringify(read.data, { comments: read.comments })
// # Pet store
// openapi: 3.1.0
// info:
//   title: Pets # shown in the portal
```

The other options are `key` (style of keys) and `lineWidth` (folding of folded blocks); the [reference](/yaml/#options) has the table.

### One scalar or key

`yamlScalar` and `yamlKey` give the text of one value or key exactly as `stringify` writes it, for code that builds YAML text itself (templates, code generators, editors):

```ts
import { yamlKey, yamlScalar } from "@api-spec/yaml"

yamlScalar("hello")       // 'hello'
yamlScalar("2026-12-06")  // '"2026-12-06"': a YAML 1.1 reader would read a date
yamlScalar("yes")         // '"yes"'
yamlScalar(1.5)           // '1.5'
yamlScalar(null)          // 'null'
yamlScalar("a\nb")        // '|-\n  a\n  b'
yamlScalar("a\nb", { multiline: "folded" }) // '>-\n  a\n\n  b'

yamlKey("/pets")                  // '/pets'
yamlKey("200")                    // '"200"'
yamlKey("200", { quote: "single" }) // "'200'"
```

### Writer-only bundles

A page or tool that only writes YAML can import the writer from `@api-spec/yaml/emit`. It has `stringify`, `yamlScalar` and `yamlKey` with the same options, and no parser in its module graph, so the parser never ends up in your bundle:

```ts
import { stringify, yamlScalar } from "@api-spec/yaml/emit"
```

## Edit a file and keep its comments

`patch` applies edits by path to a YAML text and writes it again with every comment at the node it belongs to. The edits apply in order, all or none.

```ts
import { patch } from "@api-spec/yaml"

const result = patch("# pets\nname: Pets # the title\ntags: [a]\n", [
  { op: "set", path: ["name"], value: "Pet store" },
  { op: "insert", path: ["version"], value: "1.0", before: "tags" },
  { op: "insert", path: ["tags", "-"], value: "b" },
])
if (result.ok) console.log(result.text)
```

```yaml
# pets
name: Pet store # the title
version: "1.0"
tags:
  - a
  - b
```

- `{ op: "set", path, value }` replaces a node, or adds a member at the end of its mapping.
- `{ op: "insert", path, value, before? }` adds a member that must not exist yet (before the member `before`), or an item at an index (`"-"` appends).
- `{ op: "delete", path }` removes a node that must exist; its own comments go with it, the others stay.

```ts
patch("openapi: 3.1.0\ninfo:\n  title: Pets # name\n  version: 1.0.0\npaths: {}\n", [
  { op: "delete", path: ["info", "version"] },
])
// { ok: true, text: 'openapi: 3.1.0\ninfo:\n  title: Pets # name\npaths: {}\n' }
```

When an edit cannot be applied, nothing changes and the result says which edit failed and why:

```ts
patch("a: 1\n", [{ op: "delete", path: ["b"] }])            // { ok: false, index: 0, reason: 'missing', issues: [] }
patch("a: 1\n", [{ op: "insert", path: ["a"], value: 2 }])  // { ok: false, index: 0, reason: 'exists', issues: [] }
```

`reason` is `missing`, `exists` or `not-container`. A text that is not JSON data as written (a syntax error, anchors and aliases, custom tags, non-string keys) gives `index: -1`, `reason: 'parse'` and the problems in `issues`:

```ts
patch("a: &x 1\nb: *x\n", [{ op: "set", path: ["a"], value: 2 }])
// { ok: false, index: -1, reason: 'parse', issues: [{ code: 'anchor', ... }, { code: 'alias', ... }] }
```

`patch` takes the options of `stringify`; with `keys` it also orders every mapping after the edits.
