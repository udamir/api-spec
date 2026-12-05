// Redocly's AsyncAPI binding types: IBM MQ, Google Pub/Sub, Pulsar, ROS 2 and the bindings maps (Redocly CLI
// 2.87.0 `packages/core/src/types/asyncapi-bindings.ts`, MIT, see NOTICE).

import { BINDINGS_A } from "./document-schema-bindings-a.ts"
import { BINDINGS_B } from "./document-schema-bindings-b.ts"
import type { NodeType } from "./document-schema-types.ts"

const IbmmqServerBinding: NodeType = {
  properties: {
    groupId: { type: "string" },
    ccdtQueueManagerName: { type: "string" },
    cipherSpec: { type: "string" },
    multiEndpointServer: { type: "boolean" },
    heartBeatInterval: { type: "integer" },
    bindingVersion: { type: "string" },
  },
}

const IbmmqChannelQueue: NodeType = {
  properties: {
    objectName: { type: "string" },
    isPartitioned: { type: "boolean" },
    exclusive: { type: "boolean" },
  },
  required: ["objectName"],
}

const IbmmqChannelTopic: NodeType = {
  properties: {
    string: { type: "string" },
    objectName: { type: "string" },
    durablePermitted: { type: "boolean" },
    lastMsgRetained: { type: "boolean" },
  },
}

const IbmmqChannelBinding: NodeType = {
  properties: {
    destinationType: { type: "string", enum: ["topic", "queue"] },
    queue: "IbmmqChannelQueue",
    topic: "IbmmqChannelTopic",
    maxMsgLength: { type: "integer" },
    bindingVersion: { type: "string" },
  },
}

const IbmmqMessageBinding: NodeType = {
  properties: {
    type: { type: "string", enum: ["string", "jms", "binary"] },
    headers: { type: "string" },
    description: { type: "string" },
    expiry: { type: "integer" },
    bindingVersion: { type: "string" },
  },
}

const GooglepubsubMessageStoragePolicy: NodeType = {
  properties: {
    allowedPersistenceRegions: { type: "array", items: { type: "string" } },
  },
}

const GooglepubsubSchemaSettings: NodeType = {
  properties: {
    encoding: { type: "string" },
    firstRevisionId: { type: "string" },
    lastRevisionId: { type: "string" },
    name: { type: "string" },
  },
  required: ["encoding", "name"],
}

const GooglepubsubChannelBinding: NodeType = {
  properties: {
    labels: { type: "object" },
    messageRetentionDuration: { type: "string" },
    messageStoragePolicy: "GooglepubsubMessageStoragePolicy",
    schemaSettings: "GooglepubsubSchemaSettings",
    topic: { type: "string" }, // only in bindingVersion 0.1.0
    bindingVersion: { type: "string" },
  },
}

const GooglepubsubSchema: NodeType = {
  properties: {
    name: { type: "string" },
    type: { type: "string" }, // bindingVersion 0.1.0
  },
  required: ["name"],
}

const GooglepubsubMessageBinding: NodeType = {
  properties: {
    attributes: { type: "object" },
    orderingKey: { type: "string" },
    schema: "GooglepubsubSchema",
    bindingVersion: { type: "string" },
  },
}

const PulsarServerBinding: NodeType = {
  properties: {
    tenant: { type: "string" },
    bindingVersion: { type: "string" },
  },
}

const PulsarRetention: NodeType = {
  properties: {
    time: { type: "integer" },
    size: { type: "integer" },
  },
}

const PulsarChannelBinding: NodeType = {
  properties: {
    namespace: { type: "string" },
    persistence: { type: "string", enum: ["persistent", "non-persistent"] },
    compaction: { type: "integer" },
    "geo-replication": { type: "array", items: { type: "string" } },
    retention: "PulsarRetention",
    ttl: { type: "integer" },
    deduplication: { type: "boolean" },
    bindingVersion: { type: "string" },
  },
  required: ["namespace", "persistence"],
}

const Ros2ServerBinding: NodeType = {
  properties: {
    rmwImplementation: { type: "string" },
    domainId: { type: "integer", minimum: 0 },
  },
}

const Ros2ChannelBinding: NodeType = {
  properties: {},
}

const Ros2QosPolicies: NodeType = {
  properties: {
    reliability: { type: "string", enum: ["best_effort", "reliable"] },
    history: { type: "string", enum: ["keep_last", "keep_all", "unknown"] },
    durability: { type: "string", enum: ["transient_local", "volatile"] },
    lifespan: { type: "integer" },
    deadline: { type: "integer" },
    liveliness: { type: "string", enum: ["automatic", "manual"] },
    leaseDuration: { type: "integer" },
  },
}

const Ros2OperationBinding: NodeType = {
  properties: {
    role: {
      type: "string",
      enum: ["publisher", "subscriber", "service_client", "service_server", "action_client", "action_server"],
    },
    node: { type: "string" },
    qosPolicies: "Ros2QosPolicies",
    bindingVersion: { type: "string" },
  },
}

const Ros2MessageBinding: NodeType = {
  properties: {},
}

export const ServerBindings: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    http: "HttpServerBinding",
    ws: "WsServerBinding",
    kafka: "KafkaServerBinding",
    anypointmq: "AnypointmqServerBinding",
    amqp: "AmqpServerBinding",
    amqp1: "Amqp1ServerBinding",
    mqtt: "MqttServerBinding",
    mqtt5: "Mqtt5ServerBinding",
    nats: "NatsServerBinding",
    jms: "JmsServerBinding",
    solace: "SolaceServerBinding",
    stomp: "StompServerBinding",
    redis: "RedisServerBinding",
    mercure: "MercureServerBinding",
    ibmmq: "IbmmqServerBinding",
    pulsar: "PulsarServerBinding",
  },
  additionalProperties: { type: "object" },
}

export const ChannelBindings: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    http: "HttpChannelBinding",
    ws: "WsChannelBinding",
    kafka: "KafkaChannelBinding",
    anypointmq: "AnypointmqChannelBinding",
    amqp: "AmqpChannelBinding",
    amqp1: "Amqp1ChannelBinding",
    mqtt: "MqttChannelBinding",
    mqtt5: "Mqtt5ChannelBinding",
    nats: "NatsChannelBinding",
    jms: "JmsChannelBinding",
    solace: "SolaceChannelBinding",
    stomp: "StompChannelBinding",
    redis: "RedisChannelBinding",
    mercure: "MercureChannelBinding",
    sns: "SnsChannelBinding",
    sqs: "SqsChannelBinding",
    ibmmq: "IbmmqChannelBinding",
    googlepubsub: "GooglepubsubChannelBinding",
    pulsar: "PulsarChannelBinding",
  },
  additionalProperties: { type: "object" },
}

export const OperationBindings: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    http: "HttpOperationBinding",
    ws: "WsOperationBinding",
    kafka: "KafkaOperationBinding",
    anypointmq: "AnypointmqOperationBinding",
    amqp: "AmqpOperationBinding",
    amqp1: "Amqp1OperationBinding",
    mqtt: "MqttOperationBinding",
    mqtt5: "Mqtt5OperationBinding",
    nats: "NatsOperationBinding",
    jms: "JmsOperationBinding",
    solace: "SolaceOperationBinding",
    stomp: "StompOperationBinding",
    redis: "RedisOperationBinding",
    mercure: "MercureOperationBinding",
    sns: "SnsOperationBinding",
    sqs: "SqsOperationBinding",
  },
  additionalProperties: { type: "object" },
}

export const MessageBindings: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    http: "HttpMessageBinding",
    ws: "WsMessageBinding",
    kafka: "KafkaMessageBinding",
    anypointmq: "AnypointmqMessageBinding",
    amqp: "AmqpMessageBinding",
    amqp1: "Amqp1MessageBinding",
    mqtt: "MqttMessageBinding",
    mqtt5: "Mqtt5MessageBinding",
    nats: "NatsMessageBinding",
    jms: "JmsMessageBinding",
    solace: "SolaceMessageBinding",
    stomp: "StompMessageBinding",
    redis: "RedisMessageBinding",
    mercure: "MercureMessageBinding",
    ibmmq: "IbmmqMessageBinding",
    googlepubsub: "GooglepubsubMessageBinding",
  },
  additionalProperties: { type: "object" },
}

export const AsyncApiBindings: Readonly<Record<string, NodeType>> = {
  ...BINDINGS_A,
  ...BINDINGS_B,
  IbmmqServerBinding,
  IbmmqChannelQueue,
  IbmmqChannelTopic,
  IbmmqChannelBinding,
  IbmmqMessageBinding,
  GooglepubsubMessageStoragePolicy,
  GooglepubsubSchemaSettings,
  GooglepubsubChannelBinding,
  GooglepubsubSchema,
  GooglepubsubMessageBinding,
  PulsarServerBinding,
  PulsarRetention,
  PulsarChannelBinding,
  ServerBindings,
  ChannelBindings,
  MessageBindings,
  OperationBindings,
}

export const Ros2Bindings: Record<string, NodeType> = {
  Ros2ServerBinding,
  Ros2ChannelBinding,
  Ros2OperationBinding,
  Ros2QosPolicies,
  Ros2MessageBinding,
}
