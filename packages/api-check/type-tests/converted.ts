// aspec lint rules converted from .spectral.yaml by `aspec lint convert --emit ts`.
// Each Spectral rule is a tree rule (`defineRule`): Spectral's core functions run as `spectralKernel`, the ruleset's
// own functions are imported from their modules and run by `hosted`, as Spectral's runner calls them. aspec-lint.yaml
// enables each rule by its name (`module: ./aspec-lint.rules.ts`).

import { hosted, spectralKernel } from "@api-spec/lint/compat"
import { defineRule, type PathTree } from "@api-spec/lint/rule"
import { default as __fn0 } from "./converted-functions/version-one.js"

const operationDescribedInfo = { name: "operation-described", message: "{{property}}: {{error}}", description: "Operations have a description and a summary", severity: "warn", formats: ["oas3"] } as const
const operationDescribedVisits = [
  spectralKernel("truthy", { field: "description" }, operationDescribedInfo),
  spectralKernel("defined", { field: "summary" }, operationDescribedInfo),
]
const operationDescribedPaths: PathTree = {
  "/paths": {
    "/*": {
      "/*": {
        visit: (node, ctx) => {
          for (const visit of operationDescribedVisits) visit(node, ctx)
        },
      },
    },
  },
  "/get": {
    visit: (node, ctx) => {
      for (const visit of operationDescribedVisits) visit(node, ctx)
    },
  },
  "/**": {
    "/get": {
      visit: (node, ctx) => {
        for (const visit of operationDescribedVisits) visit(node, ctx)
      },
    },
  },
}
export const operationDescribed = defineRule({
  id: "operation-described",
  severity: "warn",
  description: "Operations have a description and a summary",
  families: ["openapi"],
  versions: ["oas3_0", "oas3_1", "oas3_2"],
  follow: "resolved",
  paths: { openapi: operationDescribedPaths },
})

const tagsSortedInfo = { name: "tags-sorted", severity: "info", formats: ["oas2", "oas3"] } as const
const tagsSortedVisit = spectralKernel("alphabetical", { field: "tags", functionOptions: { keyedBy: "name" } }, tagsSortedInfo)
const tagsSortedPaths: PathTree = { visit: tagsSortedVisit }
export const tagsSorted = defineRule({
  id: "tags-sorted",
  severity: "info",
  families: ["openapi"],
  versions: ["oas2", "oas3_0", "oas3_1", "oas3_2"],
  follow: "resolved",
  paths: { openapi: tagsSortedPaths },
})

const pathKeysInfo = { name: "path-keys", severity: "error", formats: ["oas3_1"] } as const
const pathKeysKeyVisit = spectralKernel("pattern", { functionOptions: { match: "^/" }, key: true }, pathKeysInfo)
const pathKeysVisit = spectralKernel("pattern", { functionOptions: { match: "^/" } }, pathKeysInfo)
const pathKeysPaths: PathTree = { "/paths": { visit: pathKeysVisit, "/*": { visit: pathKeysKeyVisit } } }
export const pathKeys = defineRule({
  id: "path-keys",
  severity: "error",
  families: ["openapi"],
  versions: ["oas3_1"],
  follow: "resolved",
  paths: { openapi: pathKeysPaths },
})

const versionOneInfo = { name: "version-one", severity: "hint", resolved: false, formats: ["oas3"] } as const
const versionOneVisit = hosted(__fn0, { field: "version" }, versionOneInfo)
const versionOnePaths: PathTree = { "/info": { visit: versionOneVisit } }
export const versionOne = defineRule({
  id: "version-one",
  severity: "hint",
  families: ["openapi"],
  versions: ["oas3_0", "oas3_1", "oas3_2"],
  follow: "written",
  paths: { openapi: versionOnePaths },
})

export default [operationDescribed, tagsSorted, pathKeys, versionOne]
