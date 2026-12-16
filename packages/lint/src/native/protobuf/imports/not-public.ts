// `import-not-public`: no file imports another with `import public`. A public import makes the imported definitions
// visible to every file that imports this one (language specification, "Import statement"), so dependents rely on
// definitions they never import themselves; it exists for moving definitions between files, not for regular use.

import { defineNativeRule } from "../../catalog/define.ts"
import { protoFile } from "../model.ts"

export const importNotPublic = defineNativeRule({
  id: "import-not-public",
  category: "design",
  families: ["protoapi"],
  recommended: false,
  summary: "No import is public",
  rule: {
    messages: { public: 'Import "{path}" is public' },
    kinds: ["proto:File"],
    visit(node, ctx) {
      const file = protoFile(String(node.key), node.value)
      for (const [index, path] of file.imports.entries())
        if (file.importFlags[path] === "public")
          ctx.report({ message: ctx.message("public", { path }), path: ["imports", index] })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nimport public "google/protobuf/timestamp.proto";\n\nmessage Pet {}\n',
      messages: ['Import "google/protobuf/timestamp.proto" is public'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nimport "google/protobuf/timestamp.proto";\n\nmessage Pet {\n  google.protobuf.Timestamp born = 1;\n}\n',
    },
  ],
})
