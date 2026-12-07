# Rule messages

How aspec lint's native rules word their results (D-75). A native rule has aspec lint's own wording under the native profile; under a vendor's profile (`--compat redocly`, `--compat spectral`, a `redocly.yaml`, a Spectral ruleset, the vendor presets) it keeps the vendor's text byte for byte, so users who match on those texts keep them. This guide applies to every message a native rule reports under the native profile, and to the native profile of vendor rules served by the catalog's native provider (parser-js's own rules).

The helpers are in `packages/functions/src/native/messages.ts` (`quote`, `quoteList`, the templates below); `messageStyleProblems(message)` (exported by `@api-spec/lint-functions/native`) is the mechanical part of this guide, and every native-profile message of the unit tests passes it (`packages/functions/test/message-style.ts`). The messages of the native rules on the rule fixtures are snapshotted in `packages/rulesets/test/__snapshots__/native-messages.test.ts.snap` for review.

## Principles

1. **Say what is wrong, as a fact, in the present tense.** `Operation has no "operationId"`, not `Operation must have an operationId` and never `Operation should have …`. The severity says how much it matters; the message says what is there.
2. **Short.** One line, one sentence, usually under 80 characters. No second sentence; a short hint may follow after a semicolon (`; use "nodeType" instead`).
3. **Name the offending thing.** The value, key or name from the document is in the message, in double quotes: `Tag "pets" is not defined in the root "tags"`. A reader of a one-line report sees which one without opening the file.
4. **Where.** The result's location points at the problem; the message names a place only when the reader needs it to understand the problem: the path a path parameter is missing from, the server a variable belongs to, the other definition of a duplicate. Places are named by their key or value (`in path "/pets/{id}"`), not by JSON pointers; only a reference names a pointer, as written in its `$ref`.
5. **No trailing period, no "should", no vendor names** (Redocly, Spectral, vacuum, parser-js …), no "please", no "you", no exclamation marks.
6. **Neutral words of the specification.** Object names as the specification has them, in sentence case, without "object": Operation, Info, License, Server, Server variable, Parameter, Path parameter, Response, Media type, Schema, Tag, Security scheme, Security requirement, Channel, Message, Component. A field is named by its literal name in quotes.

## Quoting

- **Straight double quotes** around every name, key, field name and value from the document or the specification: `"operationId"`, `"/pets/{id}"`, `"application/json"`, `"#/components/schemas/Pet"`. Never backticks, single quotes or typographic quotes.
- **Strings** are printed as JSON prints them (`quote(value)`): `"a \"quoted\" name"`; strings longer than 60 characters are cut with `…` inside the quotes.
- **Other values** are printed as JSON, without extra quotes: `42`, `true`, `null`, `["a","b"]`.
- **Lists** of values: `"a", "b" or "c"` (`quoteList`); "and" where every item applies.
- **Numbers that are counts or limits** are plain digits: `Operation has 3 tags, more than 1`.
- **Patterns and casings**: a regular expression is a value (`does not match "^[a-z]+$"`); a casing style is a plain word (`is not kebab-case`, `camelCase`, `PascalCase`, `snake_case`).

## Templates

The common shapes, with their helper in `messages.ts`. A rule-specific message follows the closest shape.

| Shape | Template | Example |
|---|---|---|
| Missing field | `<Subject> has no "<field>"` (`missing`) | `Info has no "contact"` |
| Missing, one of several | `<Subject> has neither "<a>" nor "<b>"` | `License has neither "url" nor "identifier"` |
| Empty field | `<Subject> has an empty "<field>"` (`empty`) | `Tag "pets" has an empty "description"` |
| Invalid value | `<Subject> "<value>" is not <expected>` | `Media type "text/xml" is not allowed; allowed: "application/json"` |
| Wrong kind | `<Subject> is <actual>, not <expected>` (`typeMismatch`, `typeName`) | `Enum value 1 is a number, not a string` |
| Duplicate | `<Subject> "<value>" is not unique` (`notUnique`) | `Operation ID "getPet" is not unique` |
| Unused | `<Subject> "<name>" is not used` (`unused`) | `Security scheme "api_key" is not used` |
| Undefined name | `<Subject> "<name>" is not defined[ in <where>]` (`notDefined`) | `Server variable "port" is not defined in server "https://{host}:{port}"` |
| Unresolved reference | `Reference "<ref>" does not resolve[: <reason>]` (`unresolved`) | `Reference "#/components/schemas/Pet" does not resolve` |
| Casing | `<Subject> "<value>" is not <casing>` (`notCase`) | `Path segment "Pets" is not kebab-case` |
| Pattern | `<Subject> "<value>" does not match "<pattern>"` (`noMatch`) | `Channel name "a b" does not match "^[a-z]+$"` |
| Not allowed | `<Subject> is not allowed[ <where>]` (`notAllowed`) | `"description" next to "$ref" is not allowed` |
| Order | `<Subjects> are not in <order> order: <a> comes before <b>` | `Tags are not in alphabetical order: "a" comes before "b"` |
| Limit | `<Subject> has <n> <things>, more than <max>` / `is longer than <max> characters` | `Operation has 2 tags, more than 1` |
| Conflict | `<Subject> has both "<a>" and "<b>"` | `Example has both "value" and "externalValue"` |

Notes on the shapes:

- **Missing vs empty.** A member that is absent, `null` or `false` where the rule needs a value is missing; a present empty string, array or object is empty. A rule that checks truthiness and cannot tell them apart uses "missing".
- **Duplicates** name the value once and are reported at every occurrence (or at the later ones, as the rule's semantics say); when the other place is in another file, the message may add it: `Schema name "Pet" is not unique; also defined at "common.yaml#/Pet"`. Further places go to the result's related locations, not into the text.
- **Undefined vs unresolved.** A name looked up in a declared set (tags, security schemes, server variables, path parameters) is "not defined"; a `$ref` or another pointer that does not resolve "does not resolve".
- **Subjects with names.** When the subject has a name of its own, it follows the subject: `Server variable "port" has an empty "enum"`, `Path parameter "id" is not used in path "/pets"`.

## Options

A result message states the expected value an option sets, never the option's name: `Media type "text/plain" is not allowed; allowed: "application/json", "application/xml"`, `Operation has 2 tags, more than 1`. An option name appears only where the option changes what the problem is (`Schema "Pet" has no "title", which the "title" naming strategy needs`). Errors in the options themselves are configuration errors (`ruleset-invalid`), not results, and are worded where they are raised.

## Vendor texts

The vendor profiles keep the vendor's messages unchanged, including their quoting and punctuation; their differential tests (`packages/rulesets/test/native-*`, Redocly CLI 2.87.0) compare them byte for byte. A native rule chooses its message by the request's profile; the native profile of rules whose native behaviour is a vendor's (chapter 15 `behaviour: redocly`, `behaviour: asyncapi-parser`) is worded by this guide like every other native rule. Spectral-only rules (`implementations.native: none` in the catalog) run Spectral's implementation under the native profile with aspec lint's wording: a native message template per Spectral rule id, and the functions' texts reworded where the template shows them (`packages/rulesets/src/catalog/native-wording.ts`); `spectral:*` presets and `--compat spectral` keep Spectral's rules and texts unchanged. `document-schema`'s native default (`validator: json-schema`, Spectral's check of the official JSON Schemas) shows the schema validator's text as one clause starting with a capital letter (`"version" property must be string`): its messages name the member and the keyword that failed, which a template could not say better.

## Survey of the vendors' wording

Written against the messages of Spectral 6.17.1 / spectral-rulesets 1.23.1 and Redocly CLI 2.87.0 for the same checks, to avoid their ambiguities rather than to follow their phrasing.

- **Imperatives and "should".** Both vendors mostly word requirements (`must have`, `should contain`, `should be defined`), which reads as advice and hides what was found. aspec lint states the fact (`has no`, `is not defined`, `is not unique`).
- **Missing names.** Several vendor messages name only the kind of problem (`Operation tags should be defined in global tags.`, `Every operation must have a unique operationId.`) and leave the reader to find the value at the location. aspec lint names the value (`Tag "pets" is not defined in the root "tags"`, `Operation ID "getPet" is not unique`).
- **Mixed quoting.** The vendors mix backticks, single and double quotes, sometimes within one message, and quote field names and values alike in some messages but not others. aspec lint has one quoting style for both.
- **Object vs field.** Redocly's `Info object should contain \`contact\` field.` and Spectral's `Info object must have "contact" object.` both repeat the kind of the member. aspec lint names the member once (`Info has no "contact"`).
- **Multi-line and multi-sentence messages** (lists of other definitions, a second sentence of advice) break one-line reporters and dashboards. aspec lint keeps one line and moves further places to related locations.
- **Templates showing internals** (`must NOT have additional properties`, validation library keywords) are reworded where the native rule formats them; validation details from `@api-spec/jv` follow a fixed prefix (`Example does not match the schema: …`).
