# schema-valid

Schemas meet the rules of their specification.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI, AsyncAPI, GraphQL |
| Versions | `graphapi`, `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (GraphQL)

```graphql
type Query {
  user: Usr
}

type User {
  name: String
}
```

Messages:

- Unknown type "Usr"; did you mean "User"?

### Reported (GraphQL)

```graphql
type Query {
  node: Node
}

interface Node {
  id: ID!
}

type User implements Node {
  name: String
}
```

Messages:

- Interface field Node.id expected but User does not provide it

### Passes (GraphQL)

```graphql
type Query {
  user: User
}

type User {
  name: String
}
```

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: object, required: name }
```

Messages:

- Schema is not a valid 2020-12 schema: "required" must be array

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: object, required: [name] }
```

