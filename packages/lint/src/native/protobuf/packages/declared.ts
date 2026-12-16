// `package-declared`: every file declares a package. A file without a `package` statement puts its definitions in the
// global namespace, where they can clash with the definitions of any other file (language specification, "Package";
// style guide, "Packages").

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"

export const packageDeclared = defineNativeRule({
  id: "package-declared",
  category: "design",
  families: ["protoapi"],
  recommended: true,
  summary: "Every file declares a package",
  rule: {
    messages: { missing: 'File "{file}" declares no package' },
    kinds: ["proto:File"],
    visit(node, ctx) {
      const pkg = getString(node.value, "package")
      if (pkg === undefined || pkg === "") ctx.report({ message: ctx.message("missing", { file: node.key }) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document: 'syntax = "proto3";\n\nmessage Pet {}\n',
      messages: ['File "api.proto" declares no package'],
    },
    { kind: "valid", document: 'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Pet {}\n' },
  ],
})
