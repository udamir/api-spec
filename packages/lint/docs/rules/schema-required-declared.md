# schema-required-declared

Every required property of a schema is one the schema defines.

| | |
| --- | --- |
| Category | design |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: object, required: [nmae], properties: { name: { type: string } } }
```

Messages:

- Required property "nmae" is not defined in "properties"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: object, required: [name], properties: { name: { type: string } } }
```

