# runtime-expression-valid

Runtime expressions follow the grammar of the specification.

| | |
| --- | --- |
| Category | spec |
| API types | Arazzo |
| Versions | `arazzo1` |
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
    steps:
      - stepId: find
        operationId: findPet
        outputs: { id: $response.cookie.id }
```

Messages:

- "$response.cookie.id" is not a valid runtime expression: expected "header.", "query.", "path." or "body" after "$response."

### Passes (Arazzo)

```yaml
arazzo: 1.1.0
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - workflowId: buy
    steps:
      - stepId: find
        operationId: $sourceDescriptions.api.findPet
        parameters: [{ name: Authorization, in: header, value: 'Bearer {$inputs.token}' }]
        outputs: { id: '$response.body#/id' }
```

