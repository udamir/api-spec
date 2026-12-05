// Redocly's AsyncAPI binding types (Redocly CLI 2.87.0 `types/asyncapi-bindings.ts`, MIT, see NOTICE) placed on the
// model: each protocol's binding object is the member of a `bindings` object of a server, channel, operation (trait)
// or message (trait), named by the protocol (`HttpServerBinding` → `bindings/http` of an AsyncAPI server), and the
// objects nested in some of them (`KafkaTopicConfiguration` → `bindings/kafka/topicConfiguration` of a channel).

import type { TypePosition, TypeTable } from "./positions-types.ts"

const PROTOCOLS = ["http", "ws", "kafka", "anypointmq", "amqp", "amqp1", "mqtt", "mqtt5", "nats", "jms", "solace"]
const MORE = ["stomp", "redis", "mercure"]

/** The protocols of each bindings object (AsyncAPI 2.x; 3.x adds `ros2` to every one). */
const BY_HOLDER: readonly (readonly [Holder, readonly string[]])[] = [
  ["Server", [...PROTOCOLS, ...MORE, "ibmmq", "pulsar"]],
  ["Channel", [...PROTOCOLS, ...MORE, "sns", "sqs", "ibmmq", "googlepubsub", "pulsar"]],
  ["Operation", [...PROTOCOLS, ...MORE, "sns", "sqs"]],
  ["Message", [...PROTOCOLS, ...MORE, "ibmmq", "googlepubsub"]],
]

type Holder = "Server" | "Channel" | "Operation" | "Message"

const HOLDER_KINDS: Readonly<Record<Holder, readonly string[]>> = {
  Server: ["asyncapi:Server"],
  Channel: ["asyncapi:Channel"],
  Operation: ["asyncapi:Operation", "asyncapi:OperationTrait"],
  Message: ["asyncapi:Message", "asyncapi:MessageTrait"],
}

/** Objects nested in a binding: type, holder, path below `bindings`. */
const NESTED: readonly (readonly [string, Holder, string])[] = [
  ["KafkaTopicConfiguration", "Channel", "kafka/topicConfiguration"],
  ["AmqpChannelExchange", "Channel", "amqp/exchange"],
  ["AmqpChannelQueue", "Channel", "amqp/queue"],
  ["MqttServerBindingLastWill", "Server", "mqtt/lastWill"],
  ["SnsOrdering", "Channel", "sns/ordering"],
  ["SnsPolicy", "Channel", "sns/policy"],
  ["SnsIdentifier", "Operation", "sns/topic"],
  ["SnsDeliveryPolicy", "Operation", "sns/deliveryPolicy"],
  ["SqsQueue", "Channel", "sqs/queue"],
  ["IbmmqChannelQueue", "Channel", "ibmmq/queue"],
  ["IbmmqChannelTopic", "Channel", "ibmmq/topic"],
  ["GooglepubsubMessageStoragePolicy", "Channel", "googlepubsub/messageStoragePolicy"],
  ["GooglepubsubSchemaSettings", "Channel", "googlepubsub/schemaSettings"],
  ["GooglepubsubSchema", "Message", "googlepubsub/schema"],
  ["PulsarRetention", "Channel", "pulsar/retention"],
]

const NESTED_3: readonly (readonly [string, Holder, string])[] = [["Ros2QosPolicies", "Operation", "ros2/qosPolicies"]]

const capitalized = (protocol: string): string => protocol.charAt(0).toUpperCase() + protocol.slice(1)

const at = (holder: Holder, ...paths: string[]): TypePosition => ({
  kinds: HOLDER_KINDS[holder],
  members: paths.map((path) => ["bindings", ...path.split("/")]),
})

/** The binding types of an AsyncAPI major version. */
export const bindingTypes = (v3: boolean): TypeTable => {
  const table: Record<string, TypePosition> = {}
  for (const [holder, protocols] of BY_HOLDER)
    for (const protocol of [...protocols, ...(v3 ? ["ros2"] : [])])
      table[`${capitalized(protocol)}${holder}Binding`] = at(holder, protocol)
  for (const [type, holder, path] of [...NESTED, ...(v3 ? NESTED_3 : [])])
    table[type] = type === "SqsQueue" ? at(holder, path, "sqs/deadLetterQueue") : at(holder, path)
  return table
}
