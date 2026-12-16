// `package-matches-directory`: a file of package `a.b.c` sits in the directory `a/b/c` of its module, so that the
// import path of a file tells its package and the package tells where its files are (style guide, "Files and
// packages"). The directory is the file's import path without its file name; a file at the module root is in ".".

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"

/** The directory of an import path: everything before its last `/`, or "." for a file at the root. */
export const directoryOf = (path: string): string => {
  const slash = path.lastIndexOf("/")
  return slash < 0 ? "." : path.slice(0, slash)
}

export const packageMatchesDirectory = defineNativeRule({
  id: "package-matches-directory",
  category: "design",
  families: ["protoapi"],
  recommended: true,
  summary: "The directory of every file is its package with dots as slashes",
  rule: {
    messages: { mismatch: 'Package "{package}" does not match directory "{directory}"' },
    kinds: ["proto:File"],
    visit(node, ctx) {
      const pkg = getString(node.value, "package")
      if (pkg === undefined || pkg === "") return
      const directory = directoryOf(String(node.key))
      if (directory !== pkg.replaceAll(".", "/"))
        ctx.report({ message: ctx.message("mismatch", { package: pkg, directory }), path: ["package"] })
    },
  },
  examples: [
    {
      kind: "invalid",
      document: 'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Pet {}\n',
      messages: ['Package "pets.v1" does not match directory "."'],
    },
    { kind: "valid", document: 'syntax = "proto3";\n\nmessage Pet {}\n' },
  ],
})
