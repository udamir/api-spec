import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../native-api-support.ts"
import { isSingular } from "../../../../src/rules/native/api/pluralize.ts"
import { API_RULES } from "../../../../src/rules/native/api/registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const doc = openapi("3.1.0", {
  paths: {
    "/users/{id}": { get: {}, post: {}, delete: {}, put: {} },
    "/users/{name}": { $ref: "#/components/pathItems/Shared" },
    "/getUser/{}/": { $ref: "#/components/pathItems/Shared" },
    "/files/{id}?x=1": {},
    "/": {},
    "/Pets_list/postItems": {},
  },
  webhooks: { newPet: { post: {} } },
  components: {
    pathItems: { Shared: { get: { callbacks: { cb: { "{$request.body#/url}/": { post: {}, get: {} } } } } } },
  },
})

describe("path key rules", () => {
  it.each([
    "path-declarations-must-exist",
    "path-keys-no-trailing-slash",
    "path-not-include-query",
    "paths-kebab-case",
    "no-identical-paths",
  ])("%s: natively the keys of `paths`, under Redocly every path item once", (id) => {
    expect(runBoth(rule(id), doc)).toMatchSnapshot()
  })

  it("no-http-verbs-in-paths: words or substrings, excluded paths", () => {
    expect(runNative(rule("no-http-verbs-in-paths"), doc)).toMatchInlineSnapshot(`
      [
        "/paths//getUser/{}/@key Path "/getUser/{}/" contains the HTTP method "get"",
        "/paths//Pets_list/postItems@key Path "/Pets_list/postItems" contains the HTTP method "post"",
      ]
    `)
    expect(
      runNative(rule("no-http-verbs-in-paths"), doc, {
        profile: "redocly",
        options: { splitIntoWords: true, excludedPaths: ["/getUser/{}/"] },
      }),
    ).toMatchInlineSnapshot(`
      [
        "/paths//Pets_list/postItems@key path \`/Pets_list/postItems\` should not contain http verb post",
      ]
    `)
  })

  it("path-segment-plural: singular segments, the last one ignored or excepted", () => {
    expect(runNative(rule("path-segment-plural"), doc)).toMatchInlineSnapshot(`
      [
        "/paths//getUser/{}/@key Path segment "getUser" is not plural",
        "/paths//files/{id}?x=1@key Path segment "{id}?x=1" is not plural",
        "/paths//Pets_list/postItems@key Path segment "Pets_list" is not plural",
      ]
    `)
    expect(
      runNative(rule("path-segment-plural"), doc, {
        options: { ignoreLastPathSegment: true, exceptions: ["getUser"] },
      }),
    ).toMatchInlineSnapshot(`
      [
        "/paths//Pets_list/postItems@key Path segment "Pets_list" is not plural",
      ]
    `)
  })

  it("path-segment-plural: the empty segment of a trailing slash is no word natively, singular under Redocly", () => {
    const pets = openapi("3.0.3", { paths: { "/pets/": { get: {} }, "/": {} } })
    expect(runNative(rule("path-segment-plural"), pets)).toEqual([])
    expect(runNative(rule("path-segment-plural"), pets, { profile: "redocly" })).toEqual([
      "/paths//pets/@key path segment `` should be plural.",
      "/paths//@key path segment `` should be plural.",
    ])
  })

  it("under Redocly: keys that are not paths and path items written twice", () => {
    const item = { post: {}, get: {} }
    const shared = openapi("3.1.0", {
      paths: { "/users": item, "/pets": { get: { callbacks: { c: { "{$x}": item } } } } },
      webhooks: { newPet: { post: {} } },
    })
    expect(runNative(rule("path-segment-plural"), shared, { profile: "redocly" })).toEqual([])
    expect(runNative(rule("path-http-verbs-order"), shared, { profile: "redocly" })).toEqual([
      "/paths//users/get@key Operation http verbs must be ordered.",
    ])
  })

  it("path-http-verbs-order: each method out of the order, every path item once", () => {
    expect(runBoth(rule("path-http-verbs-order"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//users/{id}/put@key Operations are not in the expected order: "put" comes before "delete"",
          "/components/pathItems/Shared/get/callbacks/cb/{$request.body#/url}//get@key Operations are not in the expected order: "get" comes before "post"",
        ],
        "redocly": [
          "/paths//users/{id}/put@key Operation http verbs must be ordered.",
          "/components/pathItems/Shared/get/callbacks/cb/{$request.body#/url}//get@key Operation http verbs must be ordered.",
        ],
      }
    `)
    expect(runNative(rule("path-http-verbs-order"), doc, { options: { order: ["delete", "put", "post", "get"] } }))
      .toMatchInlineSnapshot(`
        [
          "/paths//users/{id}/post@key Operations are not in the expected order: "post" comes before "get"",
          "/paths//users/{id}/delete@key Operations are not in the expected order: "delete" comes before "post"",
        ]
      `)
    expect(() => runNative(rule("path-http-verbs-order"), doc, { options: { order: "get" } })).toThrow(
      "path-http-verbs-order `order` option must be an array",
    )
  })

  it("reports a key of a path item inlined from another file at that file (Redocly's `location`)", () => {
    const written = { "/paths//a": { source: "/api/openapi.yaml", path: ["paths", "/a"], ref: "./paths/a.yaml" } }
    const inlined = openapi("3.1.0", { paths: { "/a": { get: {} } } })
    expect(
      runNative(rule("paths-kebab-case"), openapi("3.1.0", { paths: { "/A": {} } }), {
        profile: "redocly",
        written: {},
      }),
    ).toEqual(["/paths//A@key `/A` does not use kebab-case."])
    expect(
      runNative(rule("path-segment-plural"), inlined, { profile: "redocly", written, source: "/api/openapi.yaml" }),
    ).toEqual(["/api/paths/a.yaml#@key path segment `a` should be plural."])
    const unknown = { "/paths//a": { source: null, path: ["paths", "/a"], ref: "./paths/a.yaml" } }
    expect(runNative(rule("path-segment-plural"), inlined, { profile: "redocly", written: unknown }))
      .toMatchInlineSnapshot(`
      [
        "paths/a.yaml#@key path segment \`a\` should be plural.",
      ]
    `)
  })
})

describe("pluralize", () => {
  it.each([
    ["pets", false],
    ["pet", true],
    ["users", false],
    ["user", true],
    ["news", true],
    ["status", true],
    ["statuses", false],
    ["children", false],
    ["child", true],
    ["people", false],
    ["person", true],
    ["schema", true],
    ["schemata", false],
    ["Analysis", true],
    ["analyses", false],
    ["", true],
    ["v1", true],
    ["{id}", true],
    ["Mice", false],
    ["MOUSE", true],
    ["deer", true],
    ["pokémon", true],
    ["wolves", false],
    ["indices", false],
    ["quizzes", false],
    ["data", false],
    ["Data", false],
  ])("isSingular(%j) is %j (pluralize 8.0.0)", (word, expected) => {
    expect(isSingular(word)).toBe(expected)
  })
})
