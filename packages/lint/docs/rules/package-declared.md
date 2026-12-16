# package-declared

Every file declares a package.

| | |
| --- | --- |
| Category | design |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

message Pet {}
```

Messages:

- File "api.proto" declares no package

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message Pet {}
```

