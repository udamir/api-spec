// `path-segment-casing`: every literal segment of a path is in one case style (option `casing`, default kebab-case);
// segments with variables and empty segments are not checked.

import { defineNativeRule } from "../../catalog/define.ts"
import { notCase } from "../../catalog/messages.ts"
import { CASING_NAMES, CASINGS, isCasing, type Casing } from "../../shared/naming/index.ts"
import { pathsDocument } from "../support/operation.ts"
import { pathsTree } from "./keys.ts"

interface Options {
  readonly casing: Casing
  readonly [name: string]: unknown
}

export const pathSegmentCasing = defineNativeRule<undefined, Options>({
  id: "path-segment-casing",
  category: "naming",
  families: ["openapi"],
  recommended: false,
  summary: "Every literal segment of a path is in one case style",
  options: {
    casing: { type: "string", default: "kebab", values: CASINGS, summary: "The case style of path segments" },
  },
  rule: {
    paths: {
      openapi: pathsTree<undefined, Options>((keys, ctx) => {
        const casing = ctx.options.casing
        for (const { key, at } of keys)
          for (const segment of key.split("/"))
            if (segment !== "" && !segment.includes("{") && !isCasing(segment, casing))
              ctx.report({ message: notCase("Path segment", segment, CASING_NAMES[casing]), at })
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /petStore/{id}: {}\n"),
      messages: ['Path segment "petStore" is not kebab-case'],
    },
    { kind: "valid", document: pathsDocument("  /pet-store/{id}: {}\n") },
    { kind: "valid", document: pathsDocument("  /petStore: {}\n"), options: { casing: "camel" } },
  ],
})
