// The URL templates of a server and its variables: an OpenAPI 3.x or AsyncAPI 2.x Server Object has a `url`, an
// AsyncAPI 3.x one a `host` and an optional `pathname`; each may name variables in braces (`{port}`) that the
// server's `variables` map defines.

import { isPlainObject, type JsonObject } from "../../../core/index.ts"
import { templateVariables } from "../../shared/paths/index.ts"

/** One URL template of a server: the member it is written in and its text. */
export interface ServerTemplate {
  readonly member: string
  readonly text: string
}

/** The members of a server that hold URL templates, by catalog version. */
const membersOf = (version: string): readonly string[] => (version === "async3" ? ["host", "pathname"] : ["url"])

/** The URL templates of the server written as strings. */
export const serverTemplates = (server: JsonObject, version: string): ServerTemplate[] =>
  membersOf(version).flatMap((member) => {
    const text = server[member]
    return typeof text === "string" ? [{ member, text }] : []
  })

/** The variable names the templates use, each once. */
export const usedVariables = (templates: readonly ServerTemplate[]): Set<string> =>
  new Set(templates.flatMap((template) => templateVariables(template.text)))

/** The server's `variables` map, or an empty one. */
export const serverVariables = (server: JsonObject): JsonObject => {
  const variables = server["variables"]
  return isPlainObject(variables) ? variables : {}
}

/** How messages name the server: its first template, the URL as written. */
export const serverLabel = (templates: readonly ServerTemplate[]): string =>
  templates.map((template) => template.text).join("")

/** Versions of the server rules: OpenAPI 3.x and AsyncAPI (OpenAPI 2.0 has no Server Object). */
export const SERVER_VERSIONS = ["oas3_0", "oas3_1", "oas3_2", "async2", "async3"]

/** An OpenAPI 3.1 document with the servers list given as YAML flow text, for the rules' examples. */
export const serversDocument = (servers: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\nservers: ${servers}\n`
