# ref-no-siblings

A reference has no members next to its $ref.

| | |
| --- | --- |
| Category | refs |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.0.3
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: object }
    Cat: { $ref: '#/components/schemas/Pet', description: A cat }
```

Messages:

- Member "description" next to "$ref" is ignored in OpenAPI 3.0

### Passes (OpenAPI)

```yaml
openapi: 3.0.3
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: object }
    Cat: { $ref: '#/components/schemas/Pet' }
```

