// Documents of the AsyncAPI rule tests: a header per version and a large valid document for the robustness cases.

/** An AsyncAPI 2.6 document with the given members after `info`. */
export const doc2 = (body: string): string => `asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\n${body}`

/** An AsyncAPI 3.0 document with the given members after `info`. */
export const doc3 = (body: string): string => `asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\n${body}`

/** A deeply nested payload schema (JSON text) `depth` levels deep. */
const nested = (depth: number): string => {
  let schema = '{"type":"string"}'
  for (let level = 0; level < depth; level++) schema = `{"type":"object","properties":{"p":${schema}}}`
  return schema
}

/** A large valid AsyncAPI 3.0 document (JSON): many channels, operations and messages, and deep payload schemas. */
export const large3 = (count = 200, depth = 60): string => {
  const channels: string[] = []
  const operations: string[] = []
  for (let index = 0; index < count; index++) {
    const message = `{"payload":${nested(depth)},"examples":[{"payload":{"p":{}}}]}`
    channels.push(`"c${index}":{"address":"items/{id}/c${index}","parameters":{"id":{}},"messages":{"m":${message}}}`)
    operations.push(
      `"o${index}":{"action":"send","description":"d","channel":{"$ref":"#/channels/c${index}"},"messages":[{"$ref":"#/channels/c${index}/messages/m"}]}`,
    )
  }
  return `{"asyncapi":"3.0.0","info":{"title":"t","version":"1"},"channels":{${channels.join(",")}},"operations":{${operations.join(",")}}}`
}

/** A large valid AsyncAPI 2.6 document (JSON). */
export const large2 = (count = 200, depth = 60): string => {
  const channels: string[] = []
  for (let index = 0; index < count; index++)
    channels.push(
      `"items/{id}/c${index}":{"parameters":{"id":{}},"publish":{"operationId":"o${index}","description":"d","message":{"messageId":"m${index}","payload":${nested(depth)}}}}`,
    )
  return `{"asyncapi":"2.6.0","info":{"title":"t","version":"1"},"channels":{${channels.join(",")}}}`
}
