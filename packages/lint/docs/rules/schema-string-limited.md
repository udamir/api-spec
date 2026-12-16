# schema-string-limited

Strings the API accepts have a maximum length.

| | |
| --- | --- |
| Category | security |
| Pack | security |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:security` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      parameters: [{ name: q, in: query, schema: { type: string } }]
      responses: { '200': { description: ok } }
```

Messages:

- String schema has neither "maxLength", "enum" nor "const"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      parameters: [{ name: q, in: query, schema: { type: string, maxLength: 100 } }]
      responses: { '200': { description: ok } }
```

