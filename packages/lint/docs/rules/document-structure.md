# document-structure

Every object has the members its specification allows and requires, with the value types it states.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI, AsyncAPI, Arazzo |
| Versions | `arazzo1`, `async2`, `async3`, `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - workflowId: buy
    steps: [{ stepId: find, operationId: findPet, retries: 3 }]
```

Messages:

- Step does not allow member "retries"

### Passes (Arazzo)

```yaml
arazzo: 1.1.0
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml, type: openapi }]
workflows:
  - workflowId: buy
    steps: [{ stepId: find, operationId: findPet, x-note: n }]
```

### Reported (AsyncAPI)

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1', summary: s }
channels: {}
```

Messages:

- Info does not allow member "summary"

### Reported (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t }
```

Messages:

- Info requires member "version"

### Passes (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
```

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: 1, version: '1', summary: s, tagline: t }
paths: {}
```

Messages:

- "tagline" is not allowed in Info
- "title" is a number, not a string

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: Pets, version: '1', x-logo: l }
paths: {}
```

