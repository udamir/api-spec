# workflow-id-unique

Workflow IDs are unique in the document.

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
  - { workflowId: buy, steps: [{ stepId: a, operationId: x }] }
  - { workflowId: buy, steps: [{ stepId: a, operationId: y }] }
```

Messages:

- Workflow ID "buy" is not unique

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - { workflowId: buy, steps: [{ stepId: a, operationId: x }] }
  - { workflowId: Buy, steps: [{ stepId: a, operationId: y }] }
```

