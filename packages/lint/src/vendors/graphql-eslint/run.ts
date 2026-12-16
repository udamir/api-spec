// The graphql-eslint runner: the plugin and ESLint loaded once, then each GraphQL schema document linted by ESLint with
// the plugin's parser, the document itself as the schema the schema rules read.

import { basename, dirname } from "node:path"
import type { InputKind, PreparedTool, ToolConfig, ToolIO, ToolRunner } from "../contract.ts"
import { toolConfigError, toolErrorResult } from "../errors.ts"
import { ordered } from "../order.ts"
import { GRAPHQL_ESLINT_PACKAGES, graphqlRules, importGraphqlEslint } from "./load.ts"
import { eslintResult } from "./results.ts"

/** The name a document without a path is linted under. */
const UNNAMED = "schema.graphql"

const load = async (config: ToolConfig, io: ToolIO): Promise<PreparedTool> => {
  const { modules, versions } = await importGraphqlEslint(config.origin, io)
  let settings
  try {
    settings = graphqlRules(modules, config)
  } catch (error) {
    throw toolConfigError(config.origin, "graphql-eslint", error)
  }
  const { rules, claimed } = settings
  return {
    tool: "graphql-eslint",
    config,
    files: [],
    versions,
    claimed,
    accepts: (kind: InputKind) => kind === "graphql",
    lint: async (input) => {
      try {
        const cwd = input.path === null ? input.cwd : dirname(input.path)
        const filename = input.path ?? `${cwd}/${UNNAMED}`
        const linter = new modules.Linter({ configType: "flat", cwd })
        const messages = linter.verify(
          input.text,
          [
            {
              files: ["**"],
              languageOptions: { parser: modules.parser, parserOptions: { schemaSdl: input.text, filePath: filename } },
              plugins: { "@graphql-eslint": modules.plugin },
              rules,
            },
          ],
          input.path === null ? basename(filename) : filename,
        )
        return ordered(messages.map((message) => eslintResult(message, input.path)))
      } catch (error) {
        return [toolErrorResult("graphql-eslint", input.path, error)]
      }
    },
  }
}

export const graphqlEslintRunner: ToolRunner = {
  id: "graphql-eslint",
  packages: GRAPHQL_ESLINT_PACKAGES.map((item) => item.name),
  load,
}
