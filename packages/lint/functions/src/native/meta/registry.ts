// The native ports of the catalog's info, docs, tags, servers and security rules (roadmap C4a), by canonical id.
// `server-security-defined` (AsyncAPI servers) is the `asyncapi` group's; `serverSecurityDefined` of `./security.ts`
// is the scheme part of server lists that `operation-security-defined`'s checks share, kept for its unit tests. Each
// class L and C rule carries its tree rule (design chapter 16, stage T1, `./tree/`): the tree engine runs it, the model
// engine the v1 `check`; the class X rules are collectors there (stage T2, `./tree/collectors.ts`).

import { operationDescription, operationSummary, parameterDescription } from "./docs.ts"
import { infoContact, infoLicense, licenseUrl } from "./info.ts"
import { noUnsafeMarkdown } from "./markdown.ts"
import { operationSingularTag, operationTagDefined, operationTags } from "./operation-tags.ts"
import { operationSecurityDefined } from "./security.ts"
import { operationSecurityRequired } from "./security-required.ts"
import { serverVariables } from "./server-variables.ts"
import { noEmptyServers, noServerExampleCom, noServerTrailingSlash } from "./servers.ts"
import { noDuplicatedTagNames, tagDescription, tagsAlphabetical } from "./tags.ts"
import * as tree from "./tree/index.ts"
import { ported } from "./tree/support.ts"
import type { NativeRuleImplementation } from "./types.ts"

export const metaRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "info-contact": ported(infoContact, tree.infoContact),
  "info-license": ported(infoLicense, tree.infoLicense),
  "license-url": ported(licenseUrl, tree.licenseUrl),
  "tag-description": ported(tagDescription, tree.tagDescription),
  "tags-alphabetical": ported(tagsAlphabetical, tree.tagsAlphabetical),
  "no-duplicated-tag-names": ported(noDuplicatedTagNames, tree.noDuplicatedTagNames),
  "operation-tags": ported(operationTags, tree.operationTags),
  "operation-tag-defined": ported(operationTagDefined, tree.operationTagDefined),
  "operation-singular-tag": ported(operationSingularTag, tree.operationSingularTag),
  "operation-description": ported(operationDescription, tree.operationDescription),
  "operation-summary": ported(operationSummary, tree.operationSummary),
  "parameter-description": ported(parameterDescription, tree.parameterDescription),
  "no-unsafe-markdown": ported(noUnsafeMarkdown, tree.noUnsafeMarkdown),
  "no-empty-servers": ported(noEmptyServers, tree.noEmptyServers),
  "no-server-example.com": ported(noServerExampleCom, tree.noServerExampleCom),
  "no-server-trailing-slash": ported(noServerTrailingSlash, tree.noServerTrailingSlash),
  "server-variables": ported(serverVariables, tree.serverVariables),
  "operation-security-defined": ported(operationSecurityDefined, tree.operationSecurityDefined),
  "operation-security-required": ported(operationSecurityRequired, tree.operationSecurityRequired),
}

export type { NativeProfile, NativeRuleImplementation, NativeRuleRequest } from "./types.ts"
