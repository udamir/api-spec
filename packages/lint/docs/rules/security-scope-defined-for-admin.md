# security-scope-defined-for-admin

Administrative operations need other security requirements than ordinary operations.

| | |
| --- | --- |
| Category | security |
| Pack | security |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:security` |
| Default severity | error |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `pattern` | string | `"(?:^|/)admin(?:/|$)"` | any | A regular expression (case-insensitive) matching the paths of administrative operations |

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
security: [{ oauth: [read] }]
paths:
  /pets:
    get:
      responses: { '200': { description: ok } }
  /admin/users:
    delete:
      responses: { '204': { description: ok } }
components:
  securitySchemes:
    oauth:
      type: oauth2
      flows: { clientCredentials: { tokenUrl: 'https://auth.example.com/token', scopes: { read: r, admin: a } } }
```

Messages:

- Administrative operation "DELETE /admin/users" has the same security requirements as ordinary operations

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
security: [{ oauth: [read] }]
paths:
  /pets:
    get:
      responses: { '200': { description: ok } }
  /admin/users:
    delete:
      security: [{ oauth: [admin] }]
      responses: { '204': { description: ok } }
components:
  securitySchemes:
    oauth:
      type: oauth2
      flows: { clientCredentials: { tokenUrl: 'https://auth.example.com/token', scopes: { read: r, admin: a } } }
```

