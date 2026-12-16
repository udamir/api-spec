# criterion-valid

Criteria have conditions in the syntax of their type.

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
        successCriteria: [{ context: $response.body, condition: '$.pets[', type: jsonpath }]
```

Messages:

- Criterion of type "jsonpath" has the invalid JSONPath query "$.pets["

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - workflowId: buy
    steps:
      - stepId: find
        operationId: findPet
        successCriteria:
          - condition: $statusCode == 200 && $response.body.status != 'sold'
          - { context: $response.body, condition: '$[?count(@.pets) > 0]', type: jsonpath }
          - { context: $statusCode, condition: '^2\d{2}$', type: regex }
```

