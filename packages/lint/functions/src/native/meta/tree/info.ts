// `info-contact`, `info-license` (class L) and `license-url` (class C: the document's version) as tree rules, with the
// v1 checks of `../info.ts`.

import { getProp, isObject, type NodeView, type RuleContext } from "@aspec/lint-core"
import { infoMemberReport, licenseOptions, missingLicense, nativeLicense, redoclyLicense } from "../info.ts"
import type { Problem } from "../operations.ts"
import { port, rootOf, rootState, versionOf, type Port, type Root } from "./support.ts"

const INFO = ["oas:Info", "asyncapi:Info"]

const infoMember =
  (member: string, redoclyKey: boolean): Port =>
  (request) => {
    const { message, path } = infoMemberReport(request, member, redoclyKey)
    return port({
      kinds: INFO,
      visit: (node, ctx) => {
        if (isObject(node.value) && !getProp(node.value, member)) ctx.report({ message, path, onKey: true })
      },
    })
  }

export const infoContact = infoMember("contact", true)
export const infoLicense = infoMember("license", false)

const LICENSE = ["oas:License", "asyncapi:License"]

const reporter =
  (ctx: RuleContext<Root>) =>
  (problem: Problem): void =>
    ctx.report(problem)

export const licenseUrl: Port = (request) => {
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
