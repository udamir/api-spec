// A protobuf module end to end: adapters (protoapi build, directives, own files), resolver, engine with a native rule
// on ProtoAPI kinds. Results in context files are dropped; `// aspec:ignore` suppresses by the rule name.

import type { ModelNode } from "../../src/core/index.ts"
import { protoapi } from "../../src/model/index.ts"
import { isCasing } from "../../src/native/shared/naming/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { loadProtoModule, memoryProtoIO } from "../../src/parse/index.ts"
import { lint } from "../../src/engine/index.ts"
import { brief, nativeRule, ruleset } from "./memory.ts"

const files = {
  "/ws/shop/v1/shop.proto": `syntax = "proto3";
package shop.v1;
import "common/v1/money.proto";

message Pet {
  string petName = 1;
  // aspec:ignore field-lower-snake-case
  string ownerName = 2;
  common.v1.Money price = 3;
}
`,
  "/ctx/common/v1/money.proto": `syntax = "proto3";
package common.v1;

message Money {
  int64 Units = 1;
}
`,
}

const snakeCase = nativeRule("field-lower-snake-case", ["proto:Field"], {
  aliases: ["FIELD_LOWER_SNAKE_CASE"],
  families: ["protoapi"],
  message: "Field name {error} should be lower_snake_case.",
  check: (node: ModelNode, context) => {
    const name = node.get("name")
    if (typeof name === "string" && !isCasing(name, "snake")) context.report({ message: name })
  },
})

describe("protobuf module", () => {
  it("lints own files only and honours `aspec:ignore` comments", async () => {
    const io = memoryProtoIO(files)
    const module = { directory: "/ws", roots: ["/ws"], files: ["/ws/shop/v1/shop.proto"], importPaths: ["/ctx"] }
    const document = await loadProtoModule(module, { io })
    const bundled = await bundle(document, { readFile: async () => "", parse: () => document })
    const results = await lint(bundled, ruleset([snakeCase], { formats: [protoapi] }))
    expect(brief(results)).toEqual([
      "field-lower-snake-case 1 components/messages/shop.v1.Pet/properties/petName Field name petName should be lower_snake_case. @/ws/shop/v1/shop.proto",
    ])
    expect(results[0]?.range.start.line).toBe(5)
  })
})
