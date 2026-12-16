---
layout: home

hero:
  name: api-spec
  text: API contracts as code, linted by meaning
  tagline: "aspec keeps an OpenAPI contract as a versioned source tree in git, changed only through reviewed migrations. aspec lint checks OpenAPI, AsyncAPI, Arazzo, GraphQL and protobuf."
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: Try the linter
      link: /demo
    - theme: alt
      text: Rules
      link: /lint/rules/

features:
  - title: Contract as a tree
    details: aspec init imports an OpenAPI 3.0 or 3.1 contract into one file per endpoint and versioned shared schemas.
    link: /cli/tree
  - title: Changes as migrations
    details: Every change is a small migration file; versions, history and the files a change reaches are derived.
    link: /cli/migrations
  - title: Merges by API meaning
    details: A branch whose target moved is rebased by replaying its migration, so only real disagreements reach a person.
    link: /cli/merging
  - title: aspec lint
    details: Native rules for every API format, the presets aspec:spec, aspec:recommended, aspec:all and aspec:security.
    link: /lint/
  - title: Your tool's configuration
    details: Spectral, Redocly CLI, graphql-eslint and buf configurations run through those tools, or convert to native rules.
    link: /lint/vendor-tools
  - title: jv and yaml
    details: A JSON Schema validator for draft 4 to 2020-12 and a YAML library without a depth limit, both usable on their own.
    link: /jv/
---
