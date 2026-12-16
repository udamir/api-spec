# parameter-url-input

Parameters that take a URL restrict it to an allow-list.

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
  /hooks:
    post:
      parameters: [{ name: callbackUrl, in: query, schema: { type: string, format: uri } }]
      responses: { '200': { description: ok } }
```

Messages:

- Parameter "callbackUrl" accepts any URL; restrict it with "enum" or "pattern"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /hooks:
    post:
      parameters: [{ name: callbackUrl, in: query, schema: { type: string, format: uri, pattern: '^https://hooks\\.example\\.com/' } }]
      responses: { '200': { description: ok } }
```

