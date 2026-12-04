import { describe, expect, it } from "vite-plus/test"
import { async3, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { serverVariables } from "./server-variables.ts"

const document = oas3({
  servers: [
    { url: "https://{a}.test/{b}", variables: { a: { default: "x", enum: ["y"] }, c: { default: "z" } } },
    { url: "https://{d}.test", variables: { d: { enum: [] } } },
    { url: "https://e.test", variables: {} },
    { url: 7 },
  ],
  paths: {
    "/p": { get: { servers: [{ url: "https://{x}.test/{x}" }] } },
  },
  "x-webhooks": { hook: { post: { servers: [{ url: "https://{y}.test" }] } } },
})

describe("server-variables", () => {
  it("natively: four facets on every Server object", () => {
    expect(run(serverVariables, document)).toEqual([
      '/paths/~1p/get/servers/0/url Server variable "x" is used in `url` but not defined.',
      '/servers/0/url Server variable "b" is used in `url` but not defined.',
      '/servers/0/variables/a/default Server variable "a" has a default not listed in its `enum`.',
      '/servers/0/variables/c^ Server variable "c" is defined but not used.',
      '/servers/1/variables/d/enum Server variable "d" has an empty `enum`.',
    ])
    expect(run(serverVariables, document, { facets: ["empty-enum"] })).toEqual([
      '/servers/1/variables/d/enum Server variable "d" has an empty `enum`.',
    ])
  })

  it("AsyncAPI 3: `host` and `pathname`", () => {
    const servers = { s: { host: "{h}.test", pathname: "/{p}", protocol: "mqtt", variables: { h: {}, q: {} } }, t: {} }
    expect(run(serverVariables, async3({ servers }))).toEqual([
      '/servers/s/pathname Server variable "p" is used in `pathname` but not defined.',
      '/servers/s/variables/q^ Server variable "q" is defined but not used.',
    ])
    expect(run(serverVariables, async3({ servers: { t: { protocol: "p", variables: { v: {} } } } }))).toEqual([
      '/servers/t/variables/v^ Server variable "v" is defined but not used.',
    ])
  })

  it("Redocly: no-undefined-server-variable and no-server-variables-empty-enum", () => {
    const both = [
      "/paths/~1p/get/servers/0/url The `x` variable is not defined in the `variables` objects.",
      "/servers/0/url The `b` variable is not defined in the `variables` objects.",
      "/servers/0/variables/c^ The `c` variable is not used in the server's `url` field.",
      "/servers^ Server variable define `enum` and `default`. `enum` must include default value",
      "/servers^ Server variable with `enum` must be a non-empty array.",
      "/x-webhooks/hook/post/servers/0/url The `y` variable is not defined in the `variables` objects.",
    ]
    expect(redocly(serverVariables, document)).toEqual(both)
    expect(redocly(serverVariables, document, { alias: "no-server-variables-empty-enum" })).toEqual(
      both.filter((line) => line.startsWith("/servers^")),
    )
    // each Redocly alias has its own `x-webhooks` cells (`x-webhooks:<facet>`)
    expect(
      redocly(serverVariables, document, {
        alias: "no-undefined-server-variable",
        facets: ["undefined", "x-webhooks:undefined"],
      }),
    ).toEqual(both.filter((line) => !line.startsWith("/servers^")))
    expect(
      redocly(serverVariables, document, { alias: "no-undefined-server-variable", facets: ["undefined"] }),
    ).toEqual(both.filter((line) => !line.startsWith("/servers^") && !line.startsWith("/x-webhooks")))
  })

  it("Redocly's both rules without `x-webhooks`, an unused variable of an `x-webhooks` server", () => {
    expect(redocly(serverVariables, document, { facets: [null] })).not.toContain(
      "/x-webhooks/hook/post/servers/0/url The `y` variable is not defined in the `variables` objects.",
    )
    const hooks = oas3({ "x-webhooks": { h: { servers: [{ url: "u", variables: { v: {} } }] } } })
    expect(redocly(serverVariables, hooks, { alias: "no-undefined-server-variable" })).toEqual([
      "/x-webhooks/h/servers/0/variables/v^ The `v` variable is not used in the server's `url` field.",
    ])
  })

  it("Redocly's empty-enum check of a `servers` object and of no servers", () => {
    const single = oas3({ servers: { variables: { v: { enum: ["a"], default: "b" } } } })
    expect(redocly(serverVariables, single, { alias: "no-server-variables-empty-enum" })).toEqual([
      "/servers^ Server variable define `enum` and `default`. `enum` must include default value",
    ])
    expect(redocly(serverVariables, oas3({ servers: [] }), { alias: "no-server-variables-empty-enum" })).toEqual([])
    const noDefault = oas3({ servers: [{ url: "u", variables: { v: { enum: ["a"] }, w: {} } }] })
    expect(redocly(serverVariables, noDefault, { alias: "no-server-variables-empty-enum" })).toEqual([])
  })
})
