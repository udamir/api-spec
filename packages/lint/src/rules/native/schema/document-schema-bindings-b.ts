// Redocly's AsyncAPI binding types: JMS, Solace, SNS, SQS, STOMP, Redis and Mercure (Redocly CLI 2.87.0 `packages/core/src/types/asyncapi-bindings.ts`, MIT, see NOTICE).

import { listOf, type NodeType } from "./document-schema-types.ts"

const JmsChannelBinding: NodeType = {
  properties: {
    destination: { type: "string" },
    destinationType: { type: "string" },
    bindingVersion: { type: "string" },
  },
}

const JmsServerBindingProperty: NodeType = {
  properties: {
    name: { type: "string" },
    value: {},
  },
  required: ["name", "value"],
}

const JmsServerBinding: NodeType = {
  properties: {
    jmsConnectionFactory: { type: "string" },
    properties: listOf("JmsServerBindingProperty"),
    clientID: { type: "string" },
    bindingVersion: { type: "string" },
  },
  required: ["jmsConnectionFactory"],
}

const JmsMessageBinding: NodeType = {
  properties: {
    headers: "Schema",
    bindingVersion: { type: "string" },
  },
}

const JmsOperationBinding: NodeType = {
  properties: {}, // empty object
}

// solace
const SolaceChannelBinding: NodeType = {
  properties: {}, // empty object
}

const SolaceServerBinding: NodeType = {
  properties: {
    bindingVersion: { type: "string" },
    msgVpn: { type: "string" },
    clientName: { type: "string" },
  },
}

const SolaceMessageBinding: NodeType = {
  properties: {}, // empty object
}

const SolaceDestination: NodeType = {
  properties: {
    destinationType: { type: "string", enum: ["queue", "topic"] },
    deliveryMode: { type: "string", enum: ["direct", "persistent"] },
    "queue.name": { type: "string" },
    "queue.topicSubscriptions": { type: "array", items: { type: "string" } },
    "queue.accessType": { type: "string", enum: ["exclusive", "nonexclusive"] },
    "queue.maxMsgSpoolSize": { type: "string" },
    "queue.maxMsgSpoolUsage": { type: "string" },
    "queue.maxTtl": { type: "string" },
    "topic.topicSubscriptions": { type: "array", items: { type: "string" } },
  },
}
const SolaceOperationBinding: NodeType = {
  properties: {
    bindingVersion: { type: "string" },
    destinations: listOf("SolaceDestination"),
    dmqEligible: { type: "boolean" },
    priority: { type: "integer", minimum: 0 },
    timeToLive: { type: "integer" },
  },
}

const SnsIdentifier: NodeType = {
  properties: {
    url: { type: "string" },
    email: { type: "string" },
    phone: { type: "string" },
    arn: { type: "string" },
    name: { type: "string" },
  },
}

const SnsOrdering: NodeType = {
  properties: {
    type: { type: "string", enum: ["standard", "FIFO"] },
    contentBasedDeduplication: { type: "boolean" },
  },
  required: ["type"],
}

const SnsStatement: NodeType = {
  properties: {
    effect: { type: "string", enum: ["Allow", "Deny"] },
    principal: {},
    action: {},
    resource: {},
    condition: { type: "object" },
  },
  required: ["effect", "principal", "action"],
}

const SnsPolicy: NodeType = {
  properties: { statements: listOf("SnsStatement") },
  required: ["statements"],
}

const SnsChannelBinding: NodeType = {
  properties: {
    name: { type: "string" },
    ordering: "SnsOrdering",
    policy: "SnsPolicy",
    tags: { type: "object" },
    bindingVersion: { type: "string" },
  },
  required: ["name"],
}

const SnsRedrivePolicy: NodeType = {
  properties: {
    deadLetterQueue: "SnsIdentifier",
    maxReceiveCount: { type: "integer" },
  },
  required: ["deadLetterQueue"],
}

const SnsDeliveryPolicy: NodeType = {
  properties: {
    minDelayTarget: { type: "integer" },
    maxDelayTarget: { type: "integer" },
    numRetries: { type: "integer" },
    numNoDelayRetries: { type: "integer" },
    numMinDelayRetries: { type: "integer" },
    numMaxDelayRetries: { type: "integer" },
    backoffFunction: { type: "string", enum: ["arithmetic", "exponential", "geometric", "linear"] },
    maxReceivesPerSecond: { type: "integer" },
  },
}

const SnsConsumer: NodeType = {
  properties: {
    protocol: {
      type: "string",
      enum: ["http", "https", "email", "email-json", "sms", "sqs", "application", "lambda", "firehose"],
    },
    endpoint: "SnsIdentifier",
    filterPolicy: { type: "object" },
    filterPolicyScope: { type: "string", enum: ["MessageAttributes", "MessageBody"] },
    rawMessageDelivery: { type: "boolean" },
    redrivePolicy: "SnsRedrivePolicy",
    deliveryPolicy: "SnsDeliveryPolicy",
    displayName: { type: "string" },
  },
  required: ["protocol", "endpoint", "rawMessageDelivery"],
}

const SnsOperationBinding: NodeType = {
  properties: {
    topic: "SnsIdentifier",
    consumers: listOf("SnsConsumer"),
    deliveryPolicy: "SnsDeliveryPolicy",
    bindingVersion: { type: "string" },
  },
  required: ["consumers"],
}

// sqs
const SqsIdentifier: NodeType = {
  properties: {
    arn: { type: "string" },
    name: { type: "string" },
  },
}

const SqsRedrivePolicy: NodeType = {
  properties: {
    deadLetterQueue: "SqsIdentifier",
    maxReceiveCount: { type: "integer" },
  },
  required: ["deadLetterQueue"],
}

const SqsStatement: NodeType = {
  properties: {
    effect: { type: "string", enum: ["Allow", "Deny"] },
    principal: {},
    action: {},
    resource: {},
    condition: { type: "object" },
  },
  required: ["effect", "principal", "action"],
}

const SqsPolicy: NodeType = {
  properties: { statements: listOf("SqsStatement") },
  required: ["statements"],
}

const SqsQueue: NodeType = {
  properties: {
    name: { type: "string" },
    fifoQueue: { type: "boolean" },
    deduplicationScope: { type: "string", enum: ["queue", "messageGroup"] },
    fifoThroughputLimit: { type: "string", enum: ["perQueue", "perMessageGroupId"] },
    deliveryDelay: { type: "integer" },
    visibilityTimeout: { type: "integer" },
    receiveMessageWaitTime: { type: "integer" },
    messageRetentionPeriod: { type: "integer" },
    redrivePolicy: "SqsRedrivePolicy",
    policy: "SqsPolicy",
    tags: { type: "object" },
  },
  required: ["name", "fifoQueue"],
}

const SqsOperationQueue: NodeType = {
  ...SqsQueue,
  required: ["name"],
}

const SqsChannelBinding: NodeType = {
  properties: {
    queue: "SqsQueue",
    deadLetterQueue: "SqsQueue",
    bindingVersion: { type: "string" },
  },
  required: ["queue"],
}

const SqsOperationBinding: NodeType = {
  properties: {
    queues: listOf("SqsOperationQueue"),
    bindingVersion: { type: "string" },
  },
  required: ["queues"],
}

const StompChannelBinding: NodeType = {
  properties: {}, // empty object
}

const StompServerBinding: NodeType = {
  properties: {}, // empty object
}

const StompMessageBinding: NodeType = {
  properties: {}, // empty object
}

const StompOperationBinding: NodeType = {
  properties: {}, // empty object
}

const RedisChannelBinding: NodeType = {
  properties: {}, // empty object
}

const RedisServerBinding: NodeType = {
  properties: {}, // empty object
}

const RedisMessageBinding: NodeType = {
  properties: {}, // empty object
}

const RedisOperationBinding: NodeType = {
  properties: {}, // empty object
}

const MercureChannelBinding: NodeType = {
  properties: {}, // empty object
}

const MercureServerBinding: NodeType = {
  properties: {}, // empty object
}

const MercureMessageBinding: NodeType = {
  properties: {}, // empty object
}

const MercureOperationBinding: NodeType = {
  properties: {}, // empty object
}

export const BINDINGS_B: Readonly<Record<string, NodeType>> = {
  JmsChannelBinding,
  JmsServerBindingProperty,
  JmsServerBinding,
  JmsMessageBinding,
  JmsOperationBinding,
  SolaceChannelBinding,
  SolaceServerBinding,
  SolaceMessageBinding,
  SolaceDestination,
  SolaceOperationBinding,
  SnsIdentifier,
  SnsOrdering,
  SnsStatement,
  SnsPolicy,
  SnsChannelBinding,
  SnsRedrivePolicy,
  SnsDeliveryPolicy,
  SnsConsumer,
  SnsOperationBinding,
  SqsIdentifier,
  SqsRedrivePolicy,
  SqsStatement,
  SqsPolicy,
  SqsQueue,
  SqsOperationQueue,
  SqsChannelBinding,
  SqsOperationBinding,
  StompChannelBinding,
  StompServerBinding,
  StompMessageBinding,
  StompOperationBinding,
  RedisChannelBinding,
  RedisServerBinding,
  RedisMessageBinding,
  RedisOperationBinding,
  MercureChannelBinding,
  MercureServerBinding,
  MercureMessageBinding,
  MercureOperationBinding,
}
