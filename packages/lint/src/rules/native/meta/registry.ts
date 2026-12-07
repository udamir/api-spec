// The native ports of the catalog's info, docs, tags, servers and security rules (roadmap C4a), by canonical id: each
// IR rule is its tree rule (design chapter 16), the class X rules (Redocly's `no-duplicated-tag-names`,
// `operation-security-required`) collectors. `server-security-defined` (AsyncAPI servers) is the `asyncapi` group's;
// `serverSecurityDefined` of `./security.ts` is the scheme part of server lists that `operation-security-defined`'s
// checks share, kept for its unit tests.

import { operationDescription, operationSummary, parameterDescription } from "./docs.ts"
import { infoContact, infoLicense, licenseUrl } from "./info.ts"
import { noUnsafeMarkdown } from "./markdown.ts"
import { operationSingularTag, operationTagDefined, operationTags } from "./operation-tags.ts"
import { operationSecurityDefined } from "./security.ts"
import { operationSecurityRequired } from "./security-required.ts"
import { serverVariables } from "./server-variables.ts"
import { noEmptyServers, noServerExampleCom, noServerTrailingSlash } from "./servers.ts"
import { noDuplicatedTagNames, tagDescription, tagsAlphabetical } from "./tags.ts"
import type { NativeRuleImplementation } from "./types.ts"

export const metaRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "info-contact": infoContact,
  "info-license": infoLicense,
  "license-url": licenseUrl,
  "tag-description": tagDescription,
  "tags-alphabetical": tagsAlphabetical,
  "no-duplicated-tag-names": noDuplicatedTagNames,
  "operation-tags": operationTags,
  "operation-tag-defined": operationTagDefined,
  "operation-singular-tag": operationSingularTag,
  "operation-description": operationDescription,
  "operation-summary": operationSummary,
  "parameter-description": parameterDescription,
  "no-unsafe-markdown": noUnsafeMarkdown,
  "no-empty-servers": noEmptyServers,
  "no-server-example.com": noServerExampleCom,
  "no-server-trailing-slash": noServerTrailingSlash,
  "server-variables": serverVariables,
  "operation-security-defined": operationSecurityDefined,
  "operation-security-required": operationSecurityRequired,
}

export type { NativeProfile, NativeRuleImplementation, NativeRuleRequest } from "./types.ts"
