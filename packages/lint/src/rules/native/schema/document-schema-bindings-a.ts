// Redocly's AsyncAPI binding types: HTTP, WebSockets, Kafka, Anypoint MQ, AMQP, MQTT and NATS (Redocly CLI 2.87.0 `packages/core/src/types/asyncapi-bindings.ts`, MIT, see NOTICE).

import { schemaOr, type NodeType } from "./document-schema-types.ts"

const HttpChannelBinding: NodeType = {
  properties: {}, // empty object
}

const HttpServerBinding: NodeType = {
  properties: {}, // empty object
}

const HttpMessageBinding: NodeType = {
  properties: {
    headers: "Schema",
    statusCode: { type: "number" },
    bindingVersion: { type: "string" },
  },
}

const HttpOperationBinding: NodeType = {
  properties: {
    type: { type: "string" }, // bindingVersion 0.1.0 (removed since 0.2.0)
    method: {
      type: "string",
      enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT", "TRACE"],
    },
    query: "Schema",
    headers: "Schema",
    bindingVersion: { type: "string" },
  },
}

const WsChannelBinding: NodeType = {
  properties: {
    method: { type: "string" },
    query: "Schema",
    headers: "Schema",
    bindingVersion: { type: "string" },
  },
}

const WsServerBinding: NodeType = {
  properties: {}, // empty object
}

const WsMessageBinding: NodeType = {
  properties: {}, // empty object
}

const WsOperationBinding: NodeType = {
  properties: {}, // empty object
}

const KafkaTopicConfiguration: NodeType = {
  properties: {
    "cleanup.policy": { type: "array", items: { enum: ["delete", "compact"] } },
    "retention.ms": { type: "integer" },
    "retention.bytes": { type: "integer" },
    "delete.retention.ms": { type: "integer" },
    "max.message.bytes": { type: "integer" },
    "confluent.key.schema.validation": { type: "boolean" },
    "confluent.key.subject.name.strategy": { type: "string" },
    "confluent.value.schema.validation": { type: "boolean" },
    "confluent.value.subject.name.strategy": { type: "string" },
  },
}
const KafkaChannelBinding: NodeType = {
  properties: {
    topic: { type: "string" },
    partitions: { type: "integer" },
    replicas: { type: "integer" },
    topicConfiguration: "KafkaTopicConfiguration",
    bindingVersion: { type: "string" },
  },
}

const KafkaServerBinding: NodeType = {
  properties: {
    schemaRegistryUrl: { type: "string" },
    schemaRegistryVendor: { type: "string" },
    bindingVersion: { type: "string" },
  },
}

const KafkaMessageBinding: NodeType = {
  properties: {
    key: "Schema",
    schemaIdLocation: { type: "string" },
    schemaIdPayloadEncoding: { type: "string" },
    schemaLookupStrategy: { type: "string" },
    bindingVersion: { type: "string" },
  },
}

const KafkaOperationBinding: NodeType = {
  properties: {
    groupId: "Schema",
    clientId: "Schema",
    bindingVersion: { type: "string" },
  },
}

const AnypointmqChannelBinding: NodeType = {
  properties: {
    destination: { type: "string" },
    destinationType: { type: "string" },
    bindingVersion: { type: "string" },
  },
}

const AnypointmqServerBinding: NodeType = {
  properties: {}, // empty object
}

const AnypointmqMessageBinding: NodeType = {
  properties: {
    headers: "Schema",
    bindingVersion: { type: "string" },
  },
}

const AnypointmqOperationBinding: NodeType = {
  properties: {}, // empty object
}

const AmqpChannelExchange: NodeType = {
  properties: {
    name: { type: "string" },
    type: { type: "string", enum: ["topic", "direct", "fanout", "default", "headers"] },
    durable: { type: "boolean" },
    autoDelete: { type: "boolean" },
    vhost: { type: "string" },
  },
}

const AmqpChannelQueue: NodeType = {
  properties: {
    name: { type: "string" },
    durable: { type: "boolean" },
    exclusive: { type: "boolean" },
    autoDelete: { type: "boolean" },
    vhost: { type: "string" },
  },
}

const AmqpChannelBinding: NodeType = {
  properties: {
    is: { type: "string", enum: ["queue", "routingKey"] },
    exchange: "AmqpChannelExchange",
    queue: "AmqpChannelQueue",
    bindingVersion: { type: "string" },
  },
}

const AmqpServerBinding: NodeType = {
  properties: {}, // empty object
}

const AmqpMessageBinding: NodeType = {
  properties: {
    contentEncoding: { type: "string" },
    messageType: { type: "string" },
    bindingVersion: { type: "string" },
  },
}

const AmqpOperationBinding: NodeType = {
  properties: {
    expiration: { type: "integer" },
    userId: { type: "string" },
    cc: { type: "array", items: { type: "string" } },
    priority: { type: "integer" },
    deliveryMode: { type: "integer" },
    mandatory: { type: "boolean" },
    bcc: { type: "array", items: { type: "string" } },
    replyTo: { type: "string" }, // bindingVersion 0.2.0 (removed in 0.3.0)
    timestamp: { type: "boolean" },
    ack: { type: "boolean" },
    bindingVersion: { type: "string" },
  },
}

const Amqp1ChannelBinding: NodeType = {
  properties: {}, // empty object
}

const Amqp1ServerBinding: NodeType = {
  properties: {}, // empty object
}

const Amqp1MessageBinding: NodeType = {
  properties: {}, // empty object
}

const Amqp1OperationBinding: NodeType = {
  properties: {}, // empty object
}

const MqttChannelBinding: NodeType = {
  properties: {}, // empty object
}

const MqttServerBindingLastWill: NodeType = {
  properties: {
    topic: { type: "string" },
    qos: { type: "integer" },
    message: { type: "string" },
    retain: { type: "boolean" },
  },
}
const MqttServerBinding: NodeType = {
  properties: {
    clientId: { type: "string" },
    cleanSession: { type: "boolean" },
    lastWill: "MqttServerBindingLastWill",
    keepAlive: { type: "integer" },
    sessionExpiryInterval: schemaOr({ type: "integer" }),
    maximumPacketSize: schemaOr({ type: "integer" }),
    bindingVersion: { type: "string" },
  },
}

const MqttMessageBinding: NodeType = {
  properties: {
    payloadFormatIndicator: { type: "integer" }, // 0 or 1
    correlationData: "Schema",
    contentType: { type: "string" },
    responseTopic: schemaOr({ type: "string" }),
    bindingVersion: { type: "string" },
  },
}

const MqttOperationBinding: NodeType = {
  properties: {
    qos: { type: "integer" },
    retain: { type: "boolean" },
    messageExpiryInterval: schemaOr({ type: "integer" }),
    bindingVersion: { type: "string" },
  },
}

const Mqtt5ChannelBinding: NodeType = {
  properties: {}, // empty object
}

const Mqtt5ServerBinding: NodeType = {
  properties: {
    // defined by the mqtt5 binding README (no JSON Schema was ever published for mqtt5)
    sessionExpiryInterval: schemaOr({ type: "integer" }),
    bindingVersion: { type: "string" },
  },
}

const Mqtt5MessageBinding: NodeType = {
  properties: {}, // empty object
}

const Mqtt5OperationBinding: NodeType = {
  properties: {}, // empty object
}

const NatsChannelBinding: NodeType = {
  properties: {}, // empty object
}

const NatsServerBinding: NodeType = {
  properties: {}, // empty object
}

const NatsMessageBinding: NodeType = {
  properties: {}, // empty object
}

const NatsOperationBinding: NodeType = {
  properties: {
    queue: { type: "string" },
    bindingVersion: { type: "string" },
  },
}

export const BINDINGS_A: Readonly<Record<string, NodeType>> = {
  HttpChannelBinding,
  HttpServerBinding,
  HttpMessageBinding,
  HttpOperationBinding,
  WsChannelBinding,
  WsServerBinding,
  WsMessageBinding,
  WsOperationBinding,
  KafkaTopicConfiguration,
  KafkaChannelBinding,
  KafkaServerBinding,
  KafkaMessageBinding,
  KafkaOperationBinding,
  AnypointmqChannelBinding,
  AnypointmqServerBinding,
  AnypointmqMessageBinding,
  AnypointmqOperationBinding,
  AmqpChannelExchange,
  AmqpChannelQueue,
  AmqpChannelBinding,
  AmqpServerBinding,
  AmqpMessageBinding,
  AmqpOperationBinding,
  Amqp1ChannelBinding,
  Amqp1ServerBinding,
  Amqp1MessageBinding,
  Amqp1OperationBinding,
  MqttChannelBinding,
  MqttServerBindingLastWill,
  MqttServerBinding,
  MqttMessageBinding,
  MqttOperationBinding,
  Mqtt5ChannelBinding,
  Mqtt5ServerBinding,
  Mqtt5MessageBinding,
  Mqtt5OperationBinding,
  NatsChannelBinding,
  NatsServerBinding,
  NatsMessageBinding,
  NatsOperationBinding,
}
