// `info-contact`, `info-license` and `license-url` (Redocly `info-license-strict`): the Info object names a contact
// and a license, and the license a URL (or, from OpenAPI 3.1, an SPDX identifier). Chapter 15: info-contact and
// info-license common to every vendor, on OpenAPI and AsyncAPI; license-url Redocly's predicate (no report without a
// license, `identifier` accepted in 3.1+). info-contact and info-license are class L tree rules, license-url class C
// (the document's version).

import { getProp, isObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import type { Problem } from "./operations.ts"
import {
  API,
  BOOLEAN,
  definedAndNonEmptyIn,
  emptyField,
  implementation,
  nativeRule,
  OPENAPI,
  port,
  REDOCLY_DOCS,
  resolveOptions,
  rootOf,
  rootState,
  versionOf,
  type PortRule,
  type Root,
  type SpecVersion,
} from "./support.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "./types.ts"
import { empty, missing } from "../messages.ts"

const INFO = ["oas:Info", "asyncapi:Info"]

/** The message and place of a missing Info member: Redocly reports a missing license on the Info key. */
export const infoMemberReport = (
  request: NativeRuleRequest,
  member: string,
  redoclyKey: boolean,
): { readonly message: string; readonly path: string[] } => {
  const redocly = request.profile === "redocly"
  return {
    message: redocly ? `Info object should contain \`${member}\` field.` : missing("Info", member),
    path: redocly && !redoclyKey ? [] : [member],
  }
}

/** A member of the Info object that must be present (Redocly reports it on the member's key). */
const infoMember = (name: string, member: string, redoclyKey: boolean): NativeRuleImplementation =>
  implementation({
    create: (request) => {
      resolveOptions(request, {}, {})
      const redocly = request.profile === "redocly"
      const { message, path } = infoMemberReport(request, member, redoclyKey)
      const tree = port({
        kinds: INFO,
        visit: (node, ctx) => {
          if (isObject(node.value) && !getProp(node.value, member)) ctx.report({ message, path, onKey: true })
        },
      })
      const families = redocly && member === "license" ? OPENAPI : API
      return nativeRule(name, { families, documentationUrl: redocly ? `${REDOCLY_DOCS}/oas/${name}` : null }, tree)
    },
  })

export const infoContact = infoMember("info-contact", "contact", true)
export const infoLicense = infoMember("info-license", "license", false)

// ---------------------------------------------------------------------------------------------------------------
// license-url
// ---------------------------------------------------------------------------------------------------------------

const LICENSE = ["oas:License", "asyncapi:License"]

export interface LicenseOptions {
  readonly acceptIdentifier: boolean
  readonly reportMissingLicense: boolean
}

const LICENSE_DEFAULTS = { acceptIdentifier: true, reportMissingLicense: false }

/** A report of the license checks. */
type LicenseReport = (problem: Problem) => void

/** Redocly's `validateOneOfDefinedAndNonEmpty` for `url` and `identifier` (OpenAPI 3.1 and 3.2). */
const oneOfUrlOrIdentifier = (value: unknown, report: LicenseReport, redocly: boolean): void => {
  const fields = ["url", "identifier"]
  if (!fields.some((field) => getProp(value, field) !== undefined))
    report({
      message: redocly
        ? "License object should contain one of the fields: `url`, `identifier`."
        : 'License has neither "url" nor "identifier"',
      onKey: true,
    })
  for (const field of fields)
    if (getProp(value, field) !== undefined && !getProp(value, field))
      report({ message: redocly ? emptyField("License", field) : empty("License", field), path: [field], onKey: true })
}

const checkUrl = (value: unknown, report: LicenseReport): void => {
  const url = getProp(value, "url")
  if (url === undefined) report({ message: missing("License", "url"), path: ["url"], onKey: true })
  else if (!url) report({ message: empty("License", "url"), path: ["url"], onKey: true })
}

/** OpenAPI 3.1 and 3.2 licenses may name an SPDX `identifier` instead of a `url`. */
const hasIdentifier = (version: SpecVersion): boolean => version === "oas3_1" || version === "oas3_2"

/** Redocly's `info-license-strict` of a License object in a document of `version`. */
export const redoclyLicense = (value: unknown, version: SpecVersion, report: LicenseReport): void => {
  if (hasIdentifier(version)) oneOfUrlOrIdentifier(value, report, true)
  else definedAndNonEmptyIn(value, "License", "url", report)
}

/** The native check of a License object in a document of `version`. */
export const nativeLicense =
  (options: LicenseOptions) =>
  (value: unknown, version: SpecVersion, report: LicenseReport): void => {
    if (options.acceptIdentifier && hasIdentifier(version)) oneOfUrlOrIdentifier(value, report, false)
    else checkUrl(value, report)
  }

/** A document whose Info has no license (Spectral's `license-url` reports it, pinned by `reportMissingLicense`). */
export const missingLicense = (root: unknown, report: LicenseReport): void => {
  const info = getProp(root, "info")
  if (isObject(info) && !getProp(info, "license"))
    report({ message: missing("Info", "license"), path: ["info", "license"], onKey: true })
}

/** The options of `license-url` (checked). */
export const licenseOptions = (request: NativeRuleRequest): LicenseOptions => {
  const resolved = resolveOptions(request, LICENSE_DEFAULTS, {
    acceptIdentifier: BOOLEAN,
    reportMissingLicense: BOOLEAN,
  })
  return {
    acceptIdentifier: resolved["acceptIdentifier"] === true,
    reportMissingLicense: resolved["reportMissingLicense"] === true,
  }
}

const reporter =
  (ctx: RuleContext<Root>) =>
  (problem: Problem): void =>
    ctx.report(problem)

/** The port of `license-url` (options checked). */
const licensePort = (request: NativeRuleRequest): PortRule => {
  const options = licenseOptions(request)
  if (request.profile === "redocly")
    return port({
      kinds: LICENSE,
      visit: (node, ctx) => redoclyLicense(node.value, versionOf(node), (problem) => ctx.report(problem)),
    })
  const license = nativeLicense(options)
  const kinds: Record<string, (node: NodeView, ctx: RuleContext<Root>) => void> = {}
  for (const kind of LICENSE) kinds[kind] = (node, ctx) => license(node.value, versionOf(node), reporter(ctx))
  if (options.reportMissingLicense)
    for (const kind of ["oas:Document", "asyncapi:Document"])
      kinds[kind] = (node, ctx) => missingLicense(rootOf(node, ctx), reporter(ctx))
  return port<Root>({ kinds, create: rootState })
}

export const licenseUrl = implementation({
  defaults: LICENSE_DEFAULTS,
  pins: {
    spectral: { acceptIdentifier: false, reportMissingLicense: true },
    redocly: { acceptIdentifier: true, reportMissingLicense: false },
    vacuum: { acceptIdentifier: true, reportMissingLicense: false },
  },
  create: (request) => {
    const tree = licensePort(request)
    const documentationUrl = request.profile === "redocly" ? `${REDOCLY_DOCS}/oas/info-license-strict` : null
    return nativeRule("license-url", { families: API, documentationUrl }, tree)
  },
})
