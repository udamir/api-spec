# depends-on-declared

Workflows and steps depend only on declared workflows and steps.

| | |
| --- | --- |
| Category | refs |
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
  - { workflowId: buy, dependsOn: [login], steps: [{ stepId: a, operationId: x }] }
```

Messages:

- Workflow "buy" depends on "login", which is not declared

### Passes (Arazzo)

```yaml
arazzo: 1.1.0
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }, { name: auth, url: auth.arazzo.yaml, type: arazzo }]
workflows:
  - { workflowId: login, steps: [{ stepId: token, operationId: x }] }
  - workflowId: buy
    dependsOn: [login, $sourceDescriptions.auth.refresh]
    steps:
      - { stepId: a, operationId: y, dependsOn: [$workflows.login.steps.token] }
      - { stepId: b, operationId: z, dependsOn: [a] }
```

