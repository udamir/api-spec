// The parser-js scenarios of parser-js-only rules (stage C11) whose fast-lint results differ from parser-js's own
// expectation, with the cause: checked by `parser-js-only.ts`, listed in fixtures/parser-js/DIVERGENCES.md by
// `scripts/convert/parser-js-rules.ts`.

const CHANNEL_PARAMETERS =
  "`asyncapi3-channel-parameters` is an alias of `channel-parameters`, implemented (as every parser-js id with a `spectral:asyncapi` equivalent) by Spectral's `asyncapi-channel-parameters`, which reports nothing for an address without parameters (an absent or null address is the channel key); parser-js's 3.x function reports every defined parameter as redundant"

export const PARSER_JS_ONLY_DIVERGENT: Readonly<Record<string, string>> = {
  "parser-js/asyncapi-is-asyncapi#1":
    "not a catalog rule (format detection): fast-lint reports `unrecognized-format` (a warning) for a document no ruleset format matches",
  "parser-js/asyncapi-is-asyncapi#2":
    'not a catalog rule (format detection): fast-lint detects "2.1.37" as AsyncAPI 2.1 (Spectral\'s `aas2_1`); parser-js accepts only the versions @asyncapi/specs publishes',
  "parser-js/asyncapi2-message-examples-custom-format#4":
    '#2 message: fast-lint, as @stoplight/spectral-functions 1.11.1 (Spectral 6.17.1), adds ". None of the schemas matched, see the other errors reported for this value" to an unmatched `oneOf`; parser-js\'s expectation comes from an earlier spectral-functions',
  "parser-js/asyncapi3-channel-parameters#3": CHANNEL_PARAMETERS,
  "parser-js/asyncapi3-channel-parameters#4": CHANNEL_PARAMETERS,
  "parser-js/asyncapi3-channel-parameters#5": CHANNEL_PARAMETERS,
  "parser-js/asyncapi3-channel-parameters#9": CHANNEL_PARAMETERS,
}
