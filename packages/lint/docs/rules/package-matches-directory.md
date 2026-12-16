# package-matches-directory

The directory of every file is its package with dots as slashes.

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

package pets.v1;

message Pet {}
```

Messages:

- Package "pets.v1" does not match directory "."

### Passes (protobuf)

```protobuf
syntax = "proto3";

message Pet {}
```

