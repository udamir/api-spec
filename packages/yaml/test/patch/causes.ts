// The listed causes of the differences between `patch` and aspec's CLI's `editYaml` (`bench/checks/patch-differential.ts`): the
// writer's own choices (S1, D-185), what yaml keeps that the JSON data model has not (tags, `...`), comment layouts
// yaml attaches elsewhere, and texts yaml 2 reads otherwise (listed for `parseDocument` in `bench/README.md`).

import { parseDocument as yamlDocument } from "yaml"

/** The first line where two texts differ, as a pair. */
const differingLines = (a: string, b: string): [string, string] => {
  const x = a.split("\n")
  const y = b.split("\n")
  let i = 0
  while (i < x.length && x[i] === y[i]) i++
  return [x[i] ?? "", y[i] ?? ""]
}

/** The listed cause of a difference, or "unexplained". */
export const cause = (ours: string, theirs: string, source: string): string => {
  const [x, y] = differingLines(ours, theirs)
  if (/\r(?!\n)/.test(source))
    return "a lone carriage return: a line break in YAML 1.2, not in yaml 2 (listed in bench/README.md#document-parse)"
  if (occurrences(x, /\\u[0-9a-f]{4}/g) > occurrences(y, /\\u[0-9a-f]{4}/g))
    return "writer: escapes are JSON's (`\\u0001`, `\\u000b`), and DEL, C1, U+2028, U+2029, U+FEFF are escaped; yaml writes `\\x01`, `\\v` and leaves the others raw"
  if (x.includes("'<<'") && !y.includes("'<<'"))
    return "writer: `<<` is quoted (a YAML 1.1 reader merges it); yaml writes it plain"
  const quote = x.indexOf('"')
  if (quote !== -1 && /\\[nr]/.test(x) && y.startsWith(x.slice(0, quote + 1)))
    return "writer: yaml folds a double-quoted string with line breaks over several rows; the writer keeps one row"
  if (x === "" && /^ +$/.test(y))
    return "writer: yaml writes the indentation on the empty rows at the start of a block scalar"
  if (/'-?[eE][0-9]+'$/.test(x) && !y.includes("'"))
    return "writer: a string like e123 is quoted (YAML 1.1 reads it as a float); yaml writes it plain"
  if (x.endsWith("-0.0") && y.endsWith("-0")) return "writer: -0 is -0.0 (js-yaml reads -0 as 0); yaml writes -0"
  if (x.startsWith('"') && /^[|>][1-9]/.test(y))
    return "writer: no indentation indicator at the root (readers disagree on its meaning there): double quotes"
  if (/^\s*(- )?[^#]*'/.test(x) && x.replaceAll("'", "") === y)
    return "writer: quotes a string yaml writes plain (YAML 1.1 or js-yaml reads it otherwise)"
  if (/[|>][-+]?( #.*)?$/.test(y) && /['"]( #.*)?$/.test(x))
    return "writer: a string of line breaks only is quoted (js-yaml cannot read it as a block at the root); yaml writes a block"
  if (/#[^\n]*[\u2028\u2029\u0085]/.test(source))
    return "a comment holding U+2028, U+2029 or U+0085: yaml takes them for line breaks"
  if (x.startsWith('"') && y.startsWith("'") && x.includes("'"))
    return "writer: under quote single, a string with ' and no \" is double-quoted (no escape needed)"
  if (y === "- " && x.startsWith("#")) return "a comment above an empty item (`-`): yaml writes it after the item"
  if (/^%YAML 1\.1/m.test(source)) return "a %YAML 1.1 document: editYaml reads it as YAML 1.2"
  if (/^%/m.test(source)) return "comments on directive lines (`%FOO … # c`): yaml keeps them in its own places"
  if (occurrences(theirs, /!!/g) > occurrences(ours, /!!/g))
    return "yaml keeps a core-schema tag (`!!str a`, `!!map`); patch writes the value, which the tag does not change"
  if (y === x.slice(2) && x.startsWith("  "))
    return "writer: a block scalar at the root has indented rows; yaml writes them at column 0"
  if (y === `${x}\r`) return "a comment line ending in CR LF among LF lines: yaml keeps the CR in the comment"
  if (y.startsWith("...") && x === "") return "yaml keeps the document end marker `...`; patch writes none"
  if (occurrences(y, /\? /g) > occurrences(x, /\? /g))
    return "a comment after a key without a value: yaml writes it as an explicit key (`? key # c`)"
  if (/^\s*\? [^\n]*#/m.test(source))
    return "a comment on an explicit key: yaml keeps it on the key (`? key # c`, `key: # c`)"
  if (/[[{][^\]}]*#/.test(source)) return "a comment inside a flow collection: yaml attaches it to another item"
  if (/^---[^\n]*\n\s*#/.test(source))
    return "a comment between `---` and the root collection: yaml keeps it on the collection, at the top when its first entry moves"
  if (commentLines(theirs) < commentLines(ours))
    return "editYaml's key order puts the file comment in place of the comment above the new first entry (lost); patch keeps both"
  return "unexplained"
}

/** Whether yaml 2 finds errors in a text (editYaml's own read then differs from the strict read). */
const yamlErrors = (text: string): boolean => yamlDocument(text, { version: "1.2" }).errors.length > 0

const occurrences = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0

const commentLines = (text: string): number => text.split("\n").filter((line) => /^\s*#/.test(line)).length

/** The cause of a difference where one side failed, or "unexplained". */
export const failureCause = (text: string, theirs: unknown): string => {
  if (/^%YAML 1\.1/m.test(text)) return "a %YAML 1.1 document: editYaml reads it as YAML 1.2 (merge keys)"
  if (/\r(?!\n)/.test(text))
    return "a lone carriage return: a line break in YAML 1.2, not in yaml 2 (listed in bench/README.md#document-parse)"
  if ((typeof theirs === "string" && theirs.includes("Document with errors")) || yamlErrors(text))
    return "yaml 2 finds errors in the text (editYaml throws); the strict read does not (listed in bench/README.md#document-parse)"
  return "unexplained"
}
