# package-versioned

The last component of every package is a version such as v1.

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

package pets;

message Pet {}
```

Messages:

- Package "pets" has no version suffix such as "v1"

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1beta1;

message Pet {}
```

