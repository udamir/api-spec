// `info-contact`, `info-license` and `license-url` (Redocly `info-license-strict`): the Info object names a contact
// and a license, and the license a URL (or, from OpenAPI 3.1, an SPDX identifier). Chapter 15: info-contact and
// info-license common to every vendor, on OpenAPI and AsyncAPI; license-url Redocly's predicate (no report without a
// license, `identifier` accepted in 3.1+).

import { getProp, isObject, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import {
  API,
  BOOLEAN,
  definedAndNonEmpty,
  documentNode,
  emptyField,
  implementation,
  OPENAPI,
  REDOCLY_DOCS,
  resolveOptions,
  versionOf,
  nativeRule,
} from "./support.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "./types.ts"
import { empty, missing } from "../messages.ts"

const INFO = ["oas:Info", "asyncapi:Info"]

/** A member of the Info object that must be present (Redocly reports it on the member's key). */
const infoMember = (name: string, member: string, redoclyKey: boolean): NativeRuleImplementation =>
  implementation({
    create: (request) => {
      resolveOptions(request, {}, {})
      const redocly = request.profile === "redocly"
      const message = redocly ? `Info object should contain \`${member}\` field.` : missing("Info", member)
      // Redocly reports a missing license on the Info key, a missing contact on the member
      const path = redocly && !redoclyKey ? [] : [member]
      return nativeRule(name, {
        on: INFO,
        families: redocly && member === "license" ? OPENAPI : API,
        documentationUrl: redocly ? `${REDOCLY_DOCS}/oas/${name}` : null,
        check: (node, context) => {
          if (isObject(node.value) && !getProp(node.value, member)) context.report({ message, path, onKey: true })
        },
      })
    },
  })

export const infoContact = infoMember("info-contact", "contact", true)
export const infoLicense = infoMember("info-license", "license", false)

// ---------------------------------------------------------------------------------------------------------------
// license-url
// ---------------------------------------------------------------------------------------------------------------

const LICENSE = ["oas:License", "asyncapi:License"]

interface LicenseOptions {
  readonly acceptIdentifier: boolean
  readonly reportMissingLicense: boolean
}

const LICENSE_DEFAULTS = { acceptIdentifier: true, reportMissingLicense: false }

/** Redocly's `validateOneOfDefinedAndNonEmpty` for `url` and `identifier` (OpenAPI 3.1 and 3.2). */
const oneOfUrlOrIdentifier = (node: ModelNode, context: NativeRuleContext, redocly: boolean): void => {
  const value = node.value
  const fields = ["url", "identifier"]
  if (!fields.some((field) => getProp(value, field) !== undefined))
    context.report({
      message: redocly
        ? "License object should contain one of the fields: `url`, `identifier`."
        : 'License has neither "url" nor "identifier"',
      onKey: true,
    })
  for (const field of fields)
    if (getProp(value, field) !== undefined && !getProp(value, field))
      context.report({
        message: redocly ? emptyField("License", field) : empty("License", field),
        path: [field],
        onKey: true,
      })
}

const checkUrl = (node: ModelNode, context: NativeRuleContext): void => {
  const url = getProp(node.value, "url")
  if (url === undefined) context.report({ message: missing("License", "url"), path: ["url"], onKey: true })
  else if (!url) context.report({ message: empty("License", "url"), path: ["url"], onKey: true })
}

/** OpenAPI 3.1 and 3.2 licenses may name an SPDX `identifier` instead of a `url`. */
const hasIdentifier = (node: ModelNode): boolean => ["oas3_1", "oas3_2"].includes(String(versionOf(node)))

const redoclyLicense = (node: ModelNode, context: NativeRuleContext): void => {
  if (hasIdentifier(node)) oneOfUrlOrIdentifier(node, context, true)
  else definedAndNonEmpty(context, node, "License", "url")
}

const nativeLicense = (options: LicenseOptions) => (node: ModelNode, context: NativeRuleContext) => {
  if (options.acceptIdentifier && hasIdentifier(node)) oneOfUrlOrIdentifier(node, context, false)
  else checkUrl(node, context)
}

/** A document whose Info has no license (Spectral's `license-url` reports it, pinned by `reportMissingLicense`). */
const missingLicense = (node: ModelNode, context: NativeRuleContext): void => {
  const info = getProp(documentNode(node).value, "info")
  if (isObject(info) && !getProp(info, "license"))
    context.report({ message: missing("Info", "license"), path: ["info", "license"], onKey: true })
}

const createLicenseUrl = (request: NativeRuleRequest) => {
  const resolved = resolveOptions(request, LICENSE_DEFAULTS, {
    acceptIdentifier: BOOLEAN,
    reportMissingLicense: BOOLEAN,
  })
  const options: LicenseOptions = {
    acceptIdentifier: resolved["acceptIdentifier"] === true,
    reportMissingLicense: resolved["reportMissingLicense"] === true,
  }
  if (request.profile === "redocly")
    return nativeRule("license-url", {
      on: LICENSE,
      families: API,
      documentationUrl: `${REDOCLY_DOCS}/oas/info-license-strict`,
      check: redoclyLicense,
    })
  const license = nativeLicense(options)
  return nativeRule("license-url", {
    on: options.reportMissingLicense ? [...LICENSE, "oas:Document", "asyncapi:Document"] : LICENSE,
    families: API,
    check: (node, context) => {
      if (node.kind.endsWith(":Document")) missingLicense(node, context)
      else license(node, context)
    },
  })
}

export const licenseUrl = implementation({
  defaults: LICENSE_DEFAULTS,
  pins: {
    spectral: { acceptIdentifier: false, reportMissingLicense: true },
    redocly: { acceptIdentifier: true, reportMissingLicense: false },
    vacuum: { acceptIdentifier: true, reportMissingLicense: false },
  },
  create: createLicenseUrl,
})
