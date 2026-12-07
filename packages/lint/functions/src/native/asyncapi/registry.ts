// The native AsyncAPI-only rules of stage C4c by canonical catalog id. parser-js's six core rules (`api-id-uri`,
// `default-content-type`, `message-messageId`, `operation-messages-from-referred-channel`,
// `required-operation-channel-unambiguity`, `required-channel-servers-unambiguity`) are served by stage C11's
// provider (`@api-spec/lint-rulesets` `asyncapi-parser`), whose implementation is their native behaviour.

import type { NativeRuleImplementation } from "../schema/implementation.ts"
import { channelsKebabCase, noChannelTrailingSlash } from "./channels.ts"
import { serverSecurityDefined } from "./security.ts"

export const asyncApiRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "no-channel-trailing-slash": noChannelTrailingSlash,
  "channels-kebab-case": channelsKebabCase,
  "server-security-defined": serverSecurityDefined,
}
