import { describe, expect, it } from "vite-plus/test"
import { async2, async3, run } from "../../native-meta-support.ts"
import {
  channelNoEmptyParameter,
  channelNoQueryNorFragment,
  channelParameters,
  channelServersRule,
  headersSchemaTypeObject,
  messageMessageId,
  messageMessageIdUniqueness,
  payloadUnsupportedSchemaFormat,
  serverNoEmptyVariable,
} from "../../../../src/rules/native/spectral/asyncapi.ts"

const VALUE = '#{{print("value")}}'

describe("server-no-empty-variable", () => {
  it("2.x: server urls; 3.x: hosts and pathnames", () => {
    expect(run(serverNoEmptyVariable, async2({ servers: { a: { url: "x/{}" }, b: { url: 1 } } }))).toEqual([
      `/servers/a/url Server URL ${VALUE} has an empty variable "{}"`,
    ])
    expect(run(serverNoEmptyVariable, async3({ servers: { a: { host: "{}", pathname: "/{}" } } }))).toEqual([
      `/servers/a/host Server {{property}} ${VALUE} has an empty variable "{}"`,
      `/servers/a/pathname Server {{property}} ${VALUE} has an empty variable "{}"`,
    ])
  })
})

describe("channel addresses", () => {
  it("2.x: the keys of the channels (or a channels string)", () => {
    expect(run(channelNoEmptyParameter, async2({ channels: { "a/{}": {}, b: {} } }))).toEqual([
      '/channels/a~1{} Channel address "{{property}}" has an empty parameter "{}"',
    ])
    expect(run(channelNoQueryNorFragment, async2({ channels: "a?b" }))).toEqual([
      '/channels Channel address "{{property}}" contains "?" or "#"',
    ])
    expect(run(channelNoQueryNorFragment, async2({ channels: 3 }))).toEqual([])
    expect(run(channelNoQueryNorFragment, { asyncapi: "2.6.0" })).toEqual([])
  })

  it("3.x: the address of each channel (or the channel when it is not an object)", () => {
    const channels = { a: { address: "x#y" }, b: "c?d", c: { address: null } }
    expect(run(channelNoQueryNorFragment, async3({ channels }))).toEqual([
      `/channels/a/address Channel address ${VALUE} contains "?" or "#"`,
      `/channels/b Channel address ${VALUE} contains "?" or "#"`,
    ])
  })
})

describe("channel-parameters", () => {
  it("reports variables without a parameter, and parameters without a variable", () => {
    const channels = {
      "a/{x}/{y}/{z}": { parameters: { x: {}, w: {} } },
      "b/{x}": { parameters: { x: {} } },
      c: { address: "c/{q}", parameters: {} },
      d: { address: 3, parameters: { p: {} } },
      e: { parameters: [] },
      f: "text",
    }
    expect(run(channelParameters, async2({ channels }))).toEqual([
      '/channels/a~1{x}~1{y}~1{z}/parameters Channel parameters "y" and "z" are not defined in "parameters"',
      '/channels/a~1{x}~1{y}~1{z}/parameters/w Channel parameter "w" is not used in the address',
      '/channels/c/parameters Channel parameter "q" is not defined in "parameters"',
    ])
    expect(
      run(
        channelParameters,
        async3({ components: { channels: { k: { address: "{a}", parameters: { $ref: "#/p" } } } }, p: {} }),
      ),
    ).toEqual(['/p Channel parameter "a" is not defined in "parameters"'])
  })
})

describe("channel-servers", () => {
  it("2.x: names of the root servers, only when every channel lists strings", () => {
    const servers = { prod: {} }
    expect(run(channelServersRule, async2({ servers, channels: { a: { servers: ["prod", "dev"] }, b: {} } }))).toEqual([
      `/channels/a/servers/1 Server ${VALUE} is not defined in the root "servers"`,
    ])
    expect(run(channelServersRule, async2({ channels: { a: { servers: ["dev"] } } }))).toEqual([
      `/channels/a/servers/0 Server ${VALUE} is not defined in the root "servers"`,
    ])
    expect(
      run(channelServersRule, async2({ servers, channels: { a: { servers: ["dev"] }, b: { servers: [1] } } })),
    ).toEqual([])
    expect(run(channelServersRule, async2({ servers, channels: { a: { servers: "dev" } } }))).toEqual([])
    expect(run(channelServersRule, async2({ servers, channels: { a: "x" } }))).toEqual([])
    expect(run(channelServersRule, async2({ servers: [], channels: { a: { servers: ["dev"] } } }))).toEqual([])
    expect(run(channelServersRule, async2({ servers, channels: [] }))).toEqual([])
    expect(run(channelServersRule, { asyncapi: "2.6.0" })).toEqual([])
  })

  it("3.x: server references as written point into the root servers", () => {
    const channels = {
      a: { servers: [{ $ref: "#/servers/s" }, { $ref: "#/components/servers/t" }, { $ref: 1 }, "x"] },
      b: "text",
      c: 3,
    }
    expect(run(channelServersRule, async3({ channels: "text" }))).toEqual([])
    expect(run(channelServersRule, async3({ channels }))).toEqual([
      `/channels/a/servers/1/$ref Channel server ${VALUE} does not reference a server of the root "servers"`,
      `/channels/b Channel server ${VALUE} does not reference a server of the root "servers"`,
    ])
  })
})

describe("headers-schema-type-object", () => {
  it("reports headers that are not object schemas", () => {
    const data = async2({
      channels: { c: { publish: { message: { headers: { type: "string" }, traits: [{ headers: null }] } } } },
      components: { messages: { m: { headers: { properties: {} } }, n: { headers: { type: "object" } } } },
    })
    expect(run(headersSchemaTypeObject, data)).toEqual([
      '/channels/c/publish/message/headers/type Headers schema is not of type "object"',
      '/channels/c/publish/message/traits/0/headers Headers schema is not of type "object"',
      '/components/messages/m/headers Headers schema is not of type "object"',
    ])
    expect(run(headersSchemaTypeObject, async3({ channels: { c: { messages: { m: { headers: [] } } } } }))).toEqual([
      '/channels/c/messages/m/headers Headers schema is not of type "object"',
    ])
  })
})

describe("payload-unsupported-schemaFormat", () => {
  it("reports a schemaFormat, and messages or payloads that are not objects", () => {
    const message = `Schema format ${VALUE} is not validated; only the default schema format is`
    expect(
      run(payloadUnsupportedSchemaFormat, async2({ components: { messages: { a: { schemaFormat: "x" }, b: {} } } })),
    ).toEqual([`/components/messages/a/schemaFormat ${message}`])
    expect(
      run(payloadUnsupportedSchemaFormat, async3({ components: { messages: { a: { payload: "text" } } } })),
    ).toEqual([`/components/messages/a/payload ${message}`])
  })
})

const message = (id: unknown, traits?: unknown) => ({ messageId: id, ...(traits === undefined ? {} : { traits }) })

describe("message ids (2.x)", () => {
  it("message-messageId-uniqueness: the last trait's id, else the message's", () => {
    const channels = {
      a: { subscribe: { message: message("x") }, publish: { message: { oneOf: [message("y"), "z", message(1)] } } },
      b: { publish: { message: message("n", [{ messageId: "x" }, "t"]) }, subscribe: { message: "m" } },
      c: { subscribe: { message: message("y") } },
    }
    expect(run(messageMessageIdUniqueness, async2({ channels }))).toEqual([
      `/channels/b/publish/message/traits/0/messageId Message ID ${VALUE} is not unique`,
      `/channels/c/subscribe/message/messageId Message ID ${VALUE} is not unique`,
    ])
  })

  it("message-messageId-uniqueness: runs only on the input its function accepts", () => {
    const duplicate = { a: { subscribe: { message: message("x") } }, b: { subscribe: { message: message("x") } } }
    const accepted = async2({ channels: { ...duplicate, subscribe: { message: { oneOf: "x" } } } })
    expect(run(messageMessageIdUniqueness, accepted)).toHaveLength(1)
    for (const subscribe of [{ message: {} }, { message: "x" }, "x"])
      expect(run(messageMessageIdUniqueness, async2({ channels: { ...duplicate, subscribe } }))).toEqual([])
    expect(run(messageMessageIdUniqueness, async2({ channels: { ...duplicate, publish: {} } }))).toHaveLength(1)
    expect(run(messageMessageIdUniqueness, async2({ channels: [] }))).toEqual([])
    expect(run(messageMessageIdUniqueness, { asyncapi: "2.6.0" })).toEqual([])
  })

  it("message-messageId: the id with the traits merged", () => {
    const data = async2({
      asyncapi: "2.4.0",
      channels: {
        a: { publish: { message: message("") }, subscribe: { message: { oneOf: [message("o"), message(null)] } } },
        b: { publish: { message: null }, subscribe: { message: "text" } },
      },
      components: {
        messages: {
          traited: message("", [{ messageId: "t" }]),
          cleared: message("m", [{ messageId: null }]),
          object: message("", [{ messageId: {} }]),
          broken: message("", "traits"),
          mixed: message("", [1]),
          plain: message("p", [{}]),
        },
        channels: { c: { publish: { message: message(undefined, []) } } },
      },
    })
    expect(run(messageMessageId, data)).toEqual([
      '/channels/a/publish/message Message has no "messageId"',
      '/channels/a/subscribe/message/oneOf/1 Message has no "messageId"',
      '/components/channels/c/publish/message Message has no "messageId"',
      '/components/messages/cleared Message has no "messageId"',
    ])
  })
})
