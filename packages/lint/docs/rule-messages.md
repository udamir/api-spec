# Rule messages

How aspec lint's native rules and declarative checks word their results (D-75). Results of external tools (Spectral, Redocly CLI, graphql-eslint, buf) keep the tool's own text.

The helpers are in `packages/lint/src/native/catalog/messages.ts` (`quote`, `quoteList`, `missing`, `empty`, `notUnique`, `unused`, `notDefined`, `unresolved`, `notCase`, `noMatch`, …); `messageStyleProblems(message)` is the mechanical part of this guide: the catalog checks every rule's message templates with it when it loads, and every message of the native rule tests passes it (`test/native/support/lint-with.ts`).

## Principles

1. **Say what is wrong, as a fact, in the present tense.** `Operation has no "operationId"`, not `Operation must have an operationId` and never `Operation should have …`. The severity says how much it matters; the message says what is there.
2. **Short.** One line, one sentence, usually under 80 characters. No second sentence; a short hint may follow after a semicolon (`; use "nodeType" instead`).
3. **Name the offending thing.** The value, key or name from the document is in the message, in double quotes: `Tag "pets" is not defined in the root "tags"`. A reader of a one-line report sees which one without opening the file.
4. **Where.** The result's location points at the problem; the message names a place only when the reader needs it to understand the problem: the path a path parameter is missing from, the server a variable belongs to, the other definition of a duplicate. Places are named by their key or value (`in path "/pets/{id}"`), not by JSON pointers; only a reference names a pointer, as written in its `$ref`.
5. **No trailing period, no "should", no tool names**, no "please", no "you", no exclamation marks.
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

A result message states the expected value an option sets, never the option's name: `Media type "text/plain" is not allowed; allowed: "application/json", "application/xml"`, `Operation has 2 tags, more than 1`. An option name appears only where the option changes what the problem is (`Schema "Pet" has no "title", which the "title" naming strategy needs`). Errors in the options themselves are configuration errors (`invalid-rule`, `invalid-configuration`), not results, and are worded where they are raised.

## Pitfalls

- **Imperatives and "should"** (`must have`, `should contain`, `should be defined`) read as advice and hide what was found. State the fact (`has no`, `is not defined`, `is not unique`).
- **Missing names.** A message that names only the kind of problem (`Every operation must have a unique operationId`) leaves the reader to find the value at the location. Name the value (`Tag "pets" is not defined in the root "tags"`, `Operation ID "getPet" is not unique`).
- **Mixed quoting.** Backticks, single and double quotes in one message, or field names quoted in some messages and not in others. One quoting style for both: double quotes.
- **Object vs field.** `Info object must have "contact" object` repeats the kind of the member. Name the member once (`Info has no "contact"`).
- **Multi-line and multi-sentence messages** (lists of other definitions, a second sentence of advice) break one-line reporters and dashboards. Keep one line and move further places to related locations.
- **Templates showing internals** (`must NOT have additional properties`, validation library keywords) are reworded where the native rule formats them; validation details from `@api-spec/jv` follow a fixed prefix (`Example does not match the schema: …`).
