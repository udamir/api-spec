// The native catalog's AsyncAPI 2.x and 3.x rules: every rule of this folder, listed here for the registry.

import type { NativeRuleSpec } from "../catalog/types.ts"
import { channelAddressNoQuery } from "./channels/address-no-query.ts"
import { channelAddressNoTrailingSlash } from "./channels/address-no-trailing-slash.ts"
import { channelParameterDeclared } from "./channels/parameter-declared.ts"
import { channelParameterInAddress } from "./channels/parameter-in-address.ts"
import { messageExampleMatchesPayload } from "./messages/example-matches-payload.ts"
import { messageIdUnique } from "./messages/id-unique.ts"
import { operationChannelDeclared } from "./operations/channel-declared.ts"
import { operationDescription } from "./operations/description.ts"
import { operationIdUnique } from "./operations/id-unique.ts"
import { operationMessageInChannel } from "./operations/message-in-channel.ts"
import { documentStructure } from "./structure/document-structure.ts"

export const RULES: readonly NativeRuleSpec[] = [
  channelAddressNoQuery,
  channelAddressNoTrailingSlash,
  channelParameterDeclared,
  channelParameterInAddress,
  documentStructure,
  messageExampleMatchesPayload,
  messageIdUnique,
  operationChannelDeclared,
  operationDescription,
  operationIdUnique,
  operationMessageInChannel,
]
