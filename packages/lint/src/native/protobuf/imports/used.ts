// `import-used`: every import of a file is needed by it. A file needs an import when one of its definitions refers to
// a definition of the imported file, or of a file the imported file re-exports through `import public`, by a field or
// RPC type, an extended message, or an option set through an extension (language specification, "Import statement").
// Public imports are not checked: they exist for the files that import this one.
//
// A document holds the definitions of an imported file only when something uses them as a type; a file imported only
// for an extended message or an option (the descriptor file of custom options) is absent from it. A file that uses a
// full name the document does not define may use it from such an absent file, so its imports of absent files count as
// used then.

import { getProp } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { definitionOf, definitions, namesUsed, protoFiles, type ProtoFile } from "../model.ts"

/** The files an import makes visible: the imported file and, transitively, the files it imports publicly. */
const visibleThrough = (path: string, files: ReadonlyMap<string, ProtoFile>): Set<string> => {
  const visible = new Set<string>([path])
  const pending = [path]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const file = files.get(next)
    if (file === undefined) continue
    for (const imported of file.imports)
      if (file.importFlags[imported] === "public" && !visible.has(imported)) {
        visible.add(imported)
        pending.push(imported)
      }
  }
  return visible
}

/** The entry of a file's used files that stands for a full name the document does not define. */
const UNDEFINED = ""

/** The other files each file refers to, by the file's import path (`UNDEFINED` for names defined nowhere). */
const filesUsed = (root: unknown, files: readonly ProtoFile[]): Map<string, Set<string>> => {
  const known = definitions(root)
  const used = new Map<string, Set<string>>()
  const owners: [string, unknown][] = [
    ...[...known.values()].map((definition): [string, unknown] => [definition.file, definition.value]),
    ...files.map((file): [string, unknown] => [file.path, getProp(getProp(root, "files"), file.path)]),
  ]
  for (const [owner, value] of owners)
    for (const name of namesUsed(value)) {
      const target = definitionOf(name, known)
      // a name without a dot is a standard option, never an extension or a type of another package
      if (target === undefined && !name.includes(".")) continue
      const file = target === undefined ? UNDEFINED : target.file
      const targets = used.get(owner)
      if (targets === undefined) used.set(owner, new Set([file]))
      else targets.add(file)
    }
  return used
}

export const importUsed = defineNativeRule({
  id: "import-used",
  category: "design",
  families: ["protoapi"],
  recommended: true,
  summary: "Every import of a file is used by it",
  rule: {
    messages: { unused: 'Import "{path}" is not used' },
    kinds: ["proto:Document"],
    visit(node, ctx) {
      const files = protoFiles(node.value)
      const byPath = new Map(files.map((file) => [file.path, file]))
      const used = filesUsed(node.value, files)
      for (const file of files)
        for (const [index, path] of file.imports.entries()) {
          if (file.importFlags[path] === "public") continue
          const needed = used.get(file.path) ?? new Set<string>()
          const isUsed = byPath.has(path)
            ? [...visibleThrough(path, byPath)].some((visible) => needed.has(visible))
            : needed.has(UNDEFINED)
          if (!isUsed)
            ctx.report({ message: ctx.message("unused", { path }), at: ["files", file.path, "imports", index] })
        }
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nimport "google/protobuf/timestamp.proto";\n\nmessage Pet {\n  string name = 1;\n}\n',
      messages: ['Import "google/protobuf/timestamp.proto" is not used'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nimport "google/protobuf/timestamp.proto";\n\nmessage Pet {\n  google.protobuf.Timestamp born = 1;\n}\n',
    },
  ],
})
