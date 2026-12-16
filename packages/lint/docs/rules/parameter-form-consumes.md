# parameter-form-consumes

An operation with form parameters consumes a form media type.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI |
| Versions | `oas2` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
swagger: '2.0'
info: { title: t, version: '1' }
paths:
  /pets:
    post:
      consumes: [application/json]
      parameters: [{ name: a, in: formData, type: string }]
      responses: { '200': { description: ok } }
```

Messages:

- Operation "POST /pets" has form parameters but no form media type in "consumes"

### Passes (OpenAPI)

```yaml
swagger: '2.0'
info: { title: t, version: '1' }
paths:
  /pets:
    post:
      consumes: [multipart/form-data]
      parameters: [{ name: a, in: formData, type: string }]
      responses: { '200': { description: ok } }
```

