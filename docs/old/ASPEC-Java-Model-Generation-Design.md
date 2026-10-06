# ASpec Java Model Generation: Requirements and Design

**Version:** 0.1 (draft)  
**Date:** 30 September 2026  
**Phase:** follows the core delivery plan of the technical design (HLD §11); covers the "Java DTO package" job that HLD §9.6 leaves out of scope (decision 24); companion of the [TypeScript client generation design](ASPEC-TS-Client-Generation-Design.md) (the TS design), whose intermediate model (TS design §5.2) it reuses  
**Related documents:** [Technical design](../ASPEC-Technical-Design.md) (the HLD), [cBridge validation](ASPEC-cBridge-Validation.md)  
**Reference implementation:** `cbridge/control-plane` (Quarkus 3.33, Java 21, `quarkus-rest-jackson`, MapStruct 1.6.3, record-builder 44), analysed at commit `ba509be0` on 30 September 2026  
**Reference artifact pattern:** `cbridge/protocols/control-plane-grpc` (`com.cbridge.protocol:control-plane-grpc`, consumed by control-plane as version 1.0.5)

## 1. Purpose and scope

The cBridge Control Plane REST contract now lives in its own repository, `cbridge/protocols/control-plane-rest`, as an ASpec tree. The Control Plane service still carries a hand-written copy of that contract in Java: 305 DTO files under `incoming/dto/`, plus about 40 domain types that its resources return directly. Nothing ties the two together: the service has no OpenAPI annotations and no static OpenAPI file, so the contract and the code match only by convention.

This design adds the Java side of the contract, built the way the gRPC protocol already is:

- the contract repository builds and publishes a **Maven artifact**, `com.cbridge.protocol:control-plane-rest`, from the tree, in its own pipeline, exactly like `control-plane-grpc` builds `cp.net.v2` from `protos/`
- the Control Plane service **adds it as a dependency** with a pinned version property, like `cbridge.protocol.control-plane-grpc.version`
- the artifact's **generated model classes replace the hand-written REST DTOs** of the client API, and its generated **JAX-RS interfaces** let the resources implement the contract, so a contract change that the service does not follow fails the service's build
- the generator supports the contract as it is: whole-file `$ref`s bundled into components, per-folder copies, and the compositions `allOf`, `oneOf` and `anyOf` without discriminators

**Not in scope:** the admin API (`/api/v1/admin/*`) and the internal API (`/internal/*`), which are not in the contract yet (§10.1); Kafka and gRPC messages, which have their own protocol artifacts; outbound REST clients to Keycloak and deploy services.

### 1.1 Requirements

| ID | Requirement |
| --- | --- |
| JG-01 | The contract repository publishes `com.cbridge.protocol:control-plane-rest` to the cbridge Nexus (snapshots and releases), with sources and Javadoc jars, through the same shared `protocol.yml` pipeline as `control-plane-grpc`. |
| JG-02 | The artifact contains immutable model classes (Java records) for every schema the operations use, with Jackson annotations that give exactly the JSON of the contract. |
| JG-03 | Compositions are supported: `allOf` (flattening and base interfaces), `oneOf` and `anyOf` without a discriminator (sealed interfaces with deduction, or flat records), scalar unions, nullable types. |
| JG-04 | Per-folder copies of one model become one Java class when the copies are identical, so the service does not map the same concept many times (§6.2). |
| JG-05 | The artifact optionally contains JAX-RS interfaces, one per resource folder, that the service's resources implement (§8). |
| JG-06 | The artifact works in Quarkus JVM and native mode: it ships a Jandex index, like `control-plane-grpc`, and registers the model for reflection. |
| JG-07 | The generated code follows the service's conventions where they matter to callers: records, record-builder `*Builder` classes for records with more than three components, boxed types, `NON_NULL` inclusion (§7). |
| JG-08 | Output is deterministic: the same bundle and configuration give byte-identical sources (HLD §7.2). |
| JG-09 | The artifact version follows the API change classification: a breaking contract change requires a major version (§9.3). |
| JG-10 | The artifact has no runtime dependencies beyond what a Quarkus REST service already provides (Jackson annotations, Jakarta REST and Validation APIs); all are `provided` or optional. |

## 2. What the reference implementation does today

The analysis of `cbridge/control-plane` found the following. Paths are under `src/main/java/com/cbridge/`.

| Area | Current approach | Evidence | Consequence for the design |
| --- | --- | --- | --- |
| DTO shape | 300 top-level records (+59 nested), 5 mutable parameter-holder classes, no Lombok, 70 `@RecordBuilder` | `incoming/dto/**`, project `CLAUDE.md` ("records with more than 3 fields must be annotated with `@RecordBuilder`") | Generate records with record-builder builders; 45 builder classes are referenced from mappers and use cases |
| Contract origin | No `@Schema`/`@Operation`/`@APIResponse`, no `META-INF/openapi.*`; `quarkus-smallrye-openapi` infers a document from code | `application.yml`, `incoming/rest/*` | The generated artifact becomes the first code-level link to the contract |
| Compositions | No `@JsonTypeInfo`, `@JsonSubTypes` or custom deserializers anywhere. Every `oneOf`/`anyOf`/`allOf` is one flat record with nullable fields; `NON_NULL` hides the unused ones; validators and mappers pick the variant | `serverstream/ServerStreamSettingsDto`, `externalreporting/ReportingServerParametersDto` ("flat, type-agnostic carrier"), `rule/ValidationResultDto`, `business/validator/ServerStreamValidator` | Both a drop-in `flat` mapping and a `typed` mapping are needed (§6.4) |
| Jackson | `serialization-inclusion: non-null`, `fail-on-unknown-properties: false`, `JsonNullableModule`, strict boolean coercion, camelCase, enums by `name()` | `application.yml`, `config/JsonNullableObjectMapperCustomizer`, `config/StrictBooleanCoercionCustomizer` | Generated annotations must give the same JSON under this configuration |
| Enums | DTOs reuse domain enums (`ServerType { MT4, MT5, cTrader }`, `MarkupType`, `RoutingProfileType`); several enum-like fields are `String` | `model/enumeration/*` | The artifact emits its own enums; mappers convert (§10.3) |
| Numbers and dates | `BigDecimal` for `numeric(17, 6)`, `Long`/`Integer` for `int64`/`uint64`/`uint32`/`uint`, epoch `Long` for time | DTO field types | Fixed format mapping (§6.6) |
| Validation | 15 Bean Validation annotations in `incoming/`; real validation is programmatic in 42 `business/validator/*` classes producing `ErrorType` codes with params | `business/validator/BaseValidator`, `incoming/handler/ConstraintViolationExceptionHandler` | Bean Validation annotations are off by default: emitting `@Size` or `@Pattern` would change the error codes clients see (§7.3) |
| Errors | `ErrorResponseDto(Error(errorCode, description, Map params))` built from `ErrorType` by 10 exception mappers; `ImportErrorResponse` for CSV imports | `incoming/dto/ErrorResponseDto`, `incoming/handler/*`, `model/enumeration/ErrorType` | The error envelope and handlers stay hand-written; generated error models serve tests and clients (§6.8) |
| Absent versus null | `JsonNullable<T>` in the three bulk-update requests, mapped to the domain `Maybe` | `lp/BulkUpdateLPSymbolsRequest`, `incoming/mapper/MaybeMapper` | Tri-state fields are generated as `JsonNullable` (§6.5) |
| Uploads and exports | 16 uploads as `@FormParam("file") InputStream`; exports return `Response` with `text/csv` | `incoming/rest/CoreResource` | Binary content is never a model class (§8.3) |
| Mappers | 37 MapStruct mappers with `unmappedTargetPolicy = ERROR`, 9 hand-written; records are built through canonical constructors | `incoming/mapper/*` | Any added property fails the service's build until the mapper handles it; this is the intended contract check (§10.4) |
| Leakage | DTOs used in `business/` (79 files), `storage/` (13), `api/storage/` (4), `config/` (1) and 138 test files; domain value objects returned directly by resources (`CoreSymbolsWithPagination`, `CreateCoreSymbol`, `UpdateLPSymbol`, `CoreAssets`, …) | grep counts | The replacement is a refactoring of the REST edge, not a package rename (§10) |
| gRPC artifact use | 15 main files import `cp.net.v2`, all in `incoming/grpc/**`; one MapStruct mapper maps protobuf types | `incoming/grpc/mtplugin/**` | The REST artifact is consumed the same way: only the REST edge imports it |

The contract side, from the generator bundle of `control-plane-rest` (201 component schemas, 164 operations):

| Construct | Count | Shape |
| --- | --- | --- |
| `allOf` | 30 | 12 `$ref` + object (extension of a base), 8 object + object, 7 object + union, 3 others |
| `oneOf` | 67 | 13 `$ref` + `$ref`, 12 object + object, 8 object + union, 34 scalar unions (integer, string, array) |
| `anyOf` | 7 | 2 `$ref` + `$ref`, 5 object members, one of them with 5 members |
| `discriminator` | 0 | No union has a tag property; members differ only by their property sets, and in the client-settings `anyOf` one member's properties are a subset of the other's |
| Copy groups | 29 groups, 137 components | 201 components have only 93 distinct structures; the largest group has 15 identical members (`…RuleValidationError`) |
| Enum values that are not Java identifiers | 38 | Sort keys such as `-name`, `-symbolGroup` |
| Property names that are Java keywords | 4 | `default` |

## 3. Architecture

```mermaid
flowchart LR
  T["control-plane-rest<br/>ASpec tree"] --> B["aspec bundle<br/>generator bundle + annotations"]
  B --> G["aspec generate java<br/>IR → Java emitter"]
  G --> S["target/generated-sources/aspec"]
  S --> M["mvn deploy<br/>(protocol.yml)"]
  M --> N[("Nexus<br/>cbridge-release")]
  N --> CP["control-plane<br/>pom dependency"]
  B --> TS["aspec generate ts<br/>(TS design)"]
```

- **One intermediate model.** `aspec generate java` builds the same validator-neutral intermediate model as the TS generator (TS design §5.2) and adds a Java emitter. Both packages therefore interpret every OpenAPI rule identically, and they can be published from one pipeline run.
- **Bundle annotations.** Java names classes nominally, so it needs information that the bundle currently drops: the tree file a component came from and its copy group. `aspec bundle` gets an option for the generator output, `bundle.outputs.generator.annotate: true`, that adds two tree-only extensions to each component schema: `x-aspec-origin` (the tree file, for example `api/v1/core/symbols/_schemas/ApiV1CoreSymbolsCoreSymbolBase.yaml`) and `x-aspec-copyGroup` (the origin file of its copy group, from the `# aspec:copy-of` link lines, HLD §2.7). The render output never carries them. This is a small bundle change (decision J-2, §12).
- **Build in the contract repository.** The generator runs inside the contract repository's Maven build (§9), so `./mvnw install` there produces the artifact locally, and the shared pipeline publishes it without changes, as it does for `control-plane-grpc`.

## 4. The artifact

### 4.1 Coordinates and layout

```text
com.cbridge.protocol:control-plane-rest:<version>
cp/rest/v1/
├── model/                          # records, enums, sealed interfaces
│   ├── core/                       # one package per top-level resource segment
│   │   ├── CoreSymbolBase.java
│   │   └── GetApiV1CoreSymbolsResponse.java
│   ├── lps/  rules/  servers/  …
│   └── shared/                     # shared enums, simple types, error models, collapsed copy groups
├── api/                            # JAX-RS interfaces, one per resource folder (optional, §8)
│   └── core/CoreSymbolsApi.java
├── client/                         # MicroProfile REST client interfaces (optional, off for cBridge)
└── support/                        # generated serializers for scalar unions, enum helpers
META-INF/jandex.idx
META-INF/aspec/cbridge-control-plane.generator.yaml   # the bundle the classes were generated from
META-INF/aspec/bundle.json
```

The root package follows the gRPC artifact's convention (`cp.net.v2`): `cp.rest.v1`, where `v1` is the contract's major API version segment, not the artifact version.

### 4.2 Dependencies

```xml
<dependencies>
  <dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-annotations</artifactId><scope>provided</scope></dependency>
  <dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId><scope>provided</scope></dependency>
  <dependency><groupId>org.openapitools</groupId><artifactId>jackson-databind-nullable</artifactId><scope>provided</scope></dependency>
  <dependency><groupId>jakarta.ws.rs</groupId><artifactId>jakarta.ws.rs-api</artifactId><scope>provided</scope></dependency>
  <dependency><groupId>jakarta.validation</groupId><artifactId>jakarta.validation-api</artifactId><scope>provided</scope></dependency>
  <dependency><groupId>io.soabase.record-builder</groupId><artifactId>record-builder-core</artifactId><scope>provided</scope></dependency>
  <dependency><groupId>io.quarkus</groupId><artifactId>quarkus-core</artifactId><scope>provided</scope><optional>true</optional></dependency>
</dependencies>
```

Versions come from the Quarkus BOM, imported as in `control-plane-grpc`, so the artifact and the service agree on Jackson and Jakarta versions. `jackson-databind` is needed only for the generated union serializers (§6.4). `quarkus-core` provides `@RegisterForReflection` for native builds. The record-builder processor runs at the artifact's build, so the `*Builder` classes are compiled into the jar and consumers need only the annotations.

### 4.3 Configuration

The configuration lives under `package.java` in `aspec.yaml` (the opaque `package` block, HLD Appendix B), next to `package.typescript` (TS design §4):

```yaml
package:
  java:
    groupId: com.cbridge.protocol
    artifactId: control-plane-rest
    rootPackage: cp.rest.v1
    compositions: flat          # flat | typed; per-schema overrides below
    typedCompositions: [ExternalReportingServerParameters, RuleValidationResult]
    interfaces: server          # none | server | client | both
    beanValidation: off         # off | structural | full
```

| Key | Default | Meaning |
| --- | --- | --- |
| `groupId`, `artifactId`, `rootPackage` | required | Coordinates and root package |
| `compositions` | `flat` | Default mapping of `oneOf`/`anyOf` (§6.4) |
| `typedCompositions` / `flatCompositions` | `[]` | Per-schema exceptions to the default, by generated class name |
| `collapseCopies` | `true` | One class per identical copy group (§6.2) |
| `interfaces` | `server` | JAX-RS server interfaces, MicroProfile REST client interfaces, both or none (§8) |
| `excludeOperations` | `[]` | Operations left out of the interfaces (for example deprecated ones not implemented, §10.1) |
| `beanValidation` | `off` | `structural`: `@NotNull` on required members and `@Valid` on nested models; `full`: also `@Size`, `@Pattern`, `@Min`, `@Max`, `@DecimalMin`, `@DecimalMax` (§7.3) |
| `builders` | `recordBuilder` | `recordBuilder` (`@RecordBuilder`, records with more than 3 components), `none` |
| `uuid` | `String` | `String` or `java.util.UUID` for `format: uuid` |
| `number` | `BigDecimal` | Java type of `type: number` without a format: `BigDecimal` or `Double` |
| `uint64` | `Long` | `Long` or `BigInteger` |
| `strictUnknownProperties` | `false` | Emit `@JsonIgnoreProperties(ignoreUnknown = false)` on models with `additionalProperties: false` |
| `javaRelease` | `21` | `maven.compiler.release` of the artifact |

## 5. Generation pipeline

```text
aspec generate java [--bundle dist/<name>.generator.yaml] [--out target/generated-sources/aspec] [--resources-out target/generated-resources/aspec] [--report <format>[=<file>],…]
```

1. **Load** the annotated generator bundle and `bundle.json`, check the bundle hash (as in TS design §5.2 step 1).
2. **Build the intermediate model** shared with the TS generator.
3. **Resolve copy groups** (§6.2) and **plan compositions** (§6.4): for each union, decide the Java shape and check that the chosen shape can tell its members apart.
4. **Name** packages, classes, record components, enum constants and methods (§6.1).
5. **Emit** records, enums, sealed interfaces, union serializers, interfaces and `package-info.java` files; copy the bundle into `META-INF/aspec/`.
6. **Format** with the pinned formatter (palantir-java-format with a fixed configuration), so bytes are stable (JG-08).
7. **Report** in the agent report contract (HLD §5.6): generated classes, collapsed copy groups, composition decisions and mapping findings (§6.10).

Compilation, the record-builder processor, Jandex indexing and the round-trip tests (§9.2) are Maven's job in the contract repository, not the generator's.

## 6. Mapping

### 6.1 Naming

- **Packages.** A component goes to `model.<segment>`, where `<segment>` is the first literal path segment after `v1` of its origin folder (`api/v1/core/symbols/_schemas/…` → `model.core`); shared definitions and collapsed copy groups that span several segments go to `model.shared`. Sixteen packages cover cBridge.
- **Classes.** The component name minus its folder prefix, which the package already expresses: `ApiV1CoreSymbolsCoreSymbolBase` → `core.CoreSymbolBase`, `ApiV1ClientsClientBase` → `clients.ClientBase`. The prefix is kept when two classes of one package would collide, with a JG-001 finding.
- **Inline schemas** get names from their position, as in TS design §6.1: `<OperationIdPascal>Request` for a request body, `<OperationIdPascal>Response` for the single success body (`…Response201` when several exist), property paths in PascalCase and `Item` for array items: `GetApiV1CoreSymbolsResponse`, `GetApiV1CoreSymbolsResponseSymbolsItem`.
- **Naming overrides.** Generated names are long, and the service's current names are shorter (`CreatedMarkupProfileResponse`). The contract may carry `x-codegen-name: CoreSymbolsPage` on a schema or `x-codegen-name` on an operation; both generators honour it, and `aspec check` verifies uniqueness (a new rule, GR-010). Overrides are the migration tool of §10: the first artifact can keep the class names the service already uses.
- **Record components** are the property names. A Java keyword (`default`, 4 in cBridge) gets a trailing underscore and `@JsonProperty("default")`; the service already uses `@JsonProperty("default")` in three DTOs.
- **Enum constants** are the values in upper snake case (`cTrader` → `C_TRADER`, `PRICING_AND_TRADING` unchanged); a value that is not an identifier maps punctuation to words (`-name` → `NAME_DESC` for a leading `-`, otherwise `_`), and the contract may set `x-enum-varnames` (HLD §2.3 allows `x-enum-*` naming extensions on shared enums) to choose names explicitly.
- **Interfaces** (§8): `<FolderPascal>Api` per resource folder (`CoreSymbolsApi`), methods named by `operationId`, or `x-codegen-name` when set.

### 6.2 Copies

The tree copies a model into every resource folder that uses it (HLD decision 51). TypeScript does not care, because its types are structural; Java classes are nominal, so 15 identical copies of `RuleValidationError` would be 15 incompatible classes and 15 MapStruct methods in the service. With `collapseCopies: true`:

- Components with the same `x-aspec-copyGroup` whose schemas are **identical** after removing annotations (`description`, `title`, `examples`, `deprecated`) become **one class**, named after the group's origin without its folder prefix, in the origin's package or in `model.shared` when the group spans packages. Every reference to any member uses that class. Differing documentation is merged into the Javadoc with the member folders listed.
- A group whose members have **drifted** (not identical, IS-012 in the tree) becomes one class per distinct structure. The generator names them after the origin plus the folder of the first member of each variant, and emits a JG-002 warning, because the split changes class names when a copy diverges. The warning also appears in `aspec review` when the contract MR causes it, so the reviewer sees the Java impact.
- Identical structures **without** a copy link are not merged: equal shape alone is not proof of the same concept (HLD §2.3, IS-006). A contract author who wants one class links the copies.

For cBridge the 201 components have 93 distinct structures (137 components in 29 identical groups), so collapsing linked copies gives fewer than 100 component classes instead of 201; the exact number depends on which identical structures carry copy links.

### 6.3 Objects and `allOf`

| Contract | Java |
| --- | --- |
| `type: object` with `properties` | `public record X(…)` with components in authored property order; `@JsonInclude(NON_NULL)` on the record, matching the service's global setting so the artifact behaves the same in any `ObjectMapper` |
| `required` | No Java effect by default (all components are boxed or references); `@NotNull` with `beanValidation: structural` |
| `allOf: [$ref Base, {properties}]` (12 in cBridge) | Records cannot extend records. The generator flattens base and extension into one record `X` with all components, **and** emits an interface `BaseFields` with the base's accessors, which both `Base` and `X` implement. Code that handles "any `LpBaseAdapter`" works against the interface; MapStruct maps the concrete records |
| `allOf` of inline objects (8) | Merged into one record |
| `allOf: [{properties}, oneOf/anyOf]` (7) | The union is resolved first (§6.4); in `typed` mode each variant record contains the common properties plus its own, and the sealed interface declares the common accessors; in `flat` mode one record with all properties |
| `allOf` with conflicting property definitions | JG-003 error: the contract is contradictory (the gate that bundles it also reports it as BD-003 when merging) |
| `additionalProperties: false` | No annotation by default, because the service ignores unknown properties globally; `@JsonIgnoreProperties(ignoreUnknown = false)` with `strictUnknownProperties` |
| `additionalProperties: <schema>` | A `Map<String, T>` component annotated `@JsonAnySetter`/`@JsonAnyGetter`; none in cBridge |

### 6.4 `oneOf` and `anyOf`

Two mappings exist, selected by `compositions` and the per-schema lists:

**`flat`** (default; what the service does today). One record with the union of all members' properties, every component nullable. The Javadoc lists the variants and which properties belong to each. `NON_NULL` inclusion gives the same JSON as the current `ServerStreamSettingsDto` or `ReportingServerParametersDto`. Business code keeps choosing the variant, as `ServerStreamValidator` does today. This mapping is lossless for JSON and makes the first migration a drop-in replacement, but the type does not say which combinations are valid.

**`typed`** (target mapping). A sealed interface with one record per member:

```java
// PUT /api/v1/clients/{client_id} (operationId updateClient), body property `settings`:
// anyOf [MTServerStreamSettingsBase, MTServerStreamPricingSettingsBase]
@JsonTypeInfo(use = JsonTypeInfo.Id.DEDUCTION, defaultImpl = MTServerStreamPricingSettingsBase.class)
@JsonSubTypes({ @JsonSubTypes.Type(MTServerStreamSettingsBase.class), @JsonSubTypes.Type(MTServerStreamPricingSettingsBase.class) })
public sealed interface UpdateClientRequestSettings permits MTServerStreamSettingsBase, MTServerStreamPricingSettingsBase {
    Boolean useSymbolsConjunction();   // common accessor
}
```

- Jackson's `DEDUCTION` picks the subtype from the property names present. The generator checks at generation time that deduction works: every member must have at least one property no other member has, except at most one member whose properties are a subset of another's, which becomes `defaultImpl`. The cBridge settings union is exactly this case (`[tradingGroups, useSymbolsConjunction, rejectClientRequestIfOffline]` versus `[useSymbolsConjunction]`).
- When deduction cannot decide (two members with the same property set, or two subset members), the generator emits a custom `JsonDeserializer` in `support/` that tries the members in order and applies `oneOf` (exactly one must fit, checked structurally: required properties present, no unknown properties when `additionalProperties: false`) or `anyOf` (first fit) semantics, and reports JG-004 so the contract author can add a discriminator.
- With a `discriminator` in the contract (none in cBridge today), the generator uses `@JsonTypeInfo(use = NAME, property = <tag>, include = EXISTING_PROPERTY)` with `@JsonSubTypes` names from the `mapping`, which is faster and gives clearer errors. §10.1 recommends adding discriminators where the service already has a tag, such as the external-reporting server `type`.
- Java 21 pattern matching then replaces the null checks in business code: `switch (settings) { case MtServerStreamSettings s -> …; case MtServerStreamPricingSettings p -> …; }`. The service's domain model already uses this style (`ServerSettings permits CTraderServerSettings, Mt5ServerSettings`).

**Scalar unions** (34 in cBridge, all copies of one `ref` property: an integer ID, a string key, or a list of either) are always typed, because a flat record cannot hold them. The generator emits a sealed interface with value records and a serializer and deserializer pair that dispatch on the JSON token type:

```java
@JsonSerialize(using = RuleErrorRefJson.Serializer.class)
@JsonDeserialize(using = RuleErrorRefJson.Deserializer.class)
public sealed interface RuleErrorRef {
    record OfId(Long value) implements RuleErrorRef {}
    record OfKey(String value) implements RuleErrorRef {}
    record OfList(List<RuleErrorRefItem> value) implements RuleErrorRef {}
}
```

Member record names come from the member's `title`, then its description when it names keys (`for keys: streamId, …` → `OfId` needs an override), then the type (`OfInteger`, `OfString`, `OfArray`); `x-codegen-name` on the member overrides them. The service currently models this field as `Object ref`.

### 6.5 Nullability, absence and defaults

| Contract | Java |
| --- | --- |
| optional property | boxed component, `null` when absent; omitted on output by `NON_NULL` |
| `type: [T, "null"]` in a response, or required and nullable | boxed component with `@JsonInclude(ALWAYS)` on that component, so an explicit `null` is written (the global `NON_NULL` would otherwise drop it) |
| `type: [T, "null"]`, **not required**, in a request body | `JsonNullable<T>`: absent (`undefined`), explicit `null` and a value are three states, as the service's bulk-update requests need; the compact constructor turns a Java `null` into `JsonNullable.undefined()`, as the current `BulkUpdateLPSymbolsRequest` does |
| `default` | Javadoc only. Defaults are applied by the service, not by deserialization, so a missing value stays distinguishable |

### 6.6 Scalars and formats

| Contract | Java | cBridge |
| --- | --- | --- |
| `string` | `String` | |
| `format: uuid` | `String` (or `UUID` with `uuid: UUID`) | 57 |
| `format: email`, `hostname`, `regex` | `String` (constraints only with `beanValidation: full`) | 13 |
| `format: binary` | not a model component: `InputStream` in interfaces (§8.3) | 16 |
| `integer` without format, `int32`, `uint32` | `Integer` | 8 `uint32` |
| `int64`, `uint`, `uint64` | `Long` (`uint64: BigInteger` optional) | 126 |
| `number` without format | `BigDecimal` (or `Double`) | |
| `numeric(17, 6)` and other decimal formats | `BigDecimal` | 18 |
| `boolean` | `Boolean` | the service's strict boolean coercion stays in its `ObjectMapper` |
| string `enum` | generated `enum` with `@JsonProperty("<value>")` on each constant and a `value()` accessor | 123 enums |
| `const` | the member's type, with a Javadoc note | |
| `array` | `List<T>`; `uniqueItems: true` → `Set<T>` backed by `LinkedHashSet` (the service already uses `@JsonDeserialize(as = LinkedHashSet.class)` in `PriceFilteringRuleDto`) | 55 `uniqueItems` |

Unknown formats map to their base type with a JG-005 warning.

### 6.7 Documentation

`description` and `title` become Javadoc; `deprecated: true` becomes `@Deprecated` plus `@deprecated` Javadoc (8 operations and 190 fields in cBridge); `examples` become `@apiNote` code blocks on the component. Each class carries `@Generated("aspec")` with the source digest, not a timestamp.

### 6.8 Error models

`shared/errors/Cp*.yaml` become typed records (`CpEntityNotFound`, `CpInvalidToken`, …) whose `params` are typed per error. They serve tests (REST-assured assertions deserialize into them) and future Java clients. The service keeps its `ErrorResponseDto`, `ErrorType` and exception mappers, because they build errors generically from `ErrorType` and a parameter map, which a per-error type cannot express without a large refactoring. The generator also emits `ErrorEnvelope`, a generic record with the common structure (`errorCode`, `description`, `Map<String, Object> params`) of all error models, which the service can adopt in place of `ErrorResponseDto.Error` later.

### 6.9 Records and builders

```java
/** Core symbol, base fields. */
@Generated(value = "aspec", comments = "sha256:59f9…")
@RecordBuilder
@RegisterForReflection
@JsonInclude(JsonInclude.Include.NON_NULL)
public record CoreSymbolBase(
        Integer id,
        String name,
        String symbolGroup,
        String baseAsset,
        String quoteAsset,
        Integer volumeDigits,
        Integer priceDigits,
        Integer pricingTimeout,
        Integer throttlingInterval
) {}
```

`@RecordBuilder` is added to records with more than three components, which is the service's own rule, so `CoreSymbolBaseBuilder.builder()` works as the 45 current builder call sites expect. `@RegisterForReflection` is added only when `quarkus-core` is on the artifact's build path (it is, via the Quarkus BOM).

### 6.10 Mapping findings

| Rule | Level | Condition |
| --- | --- | --- |
| JG-001 | I | A generated name kept its folder prefix or got a suffix to avoid a collision or a keyword |
| JG-002 | W | A copy group has drifted and was split into several classes |
| JG-003 | E | `allOf` members define the same property incompatibly |
| JG-004 | W | A union needs a custom deserializer because deduction cannot tell its members apart |
| JG-005 | W | Unknown `format`, mapped to the base type |
| JG-006 | E | A bundle example does not round-trip through its generated class (§9.2) |

## 7. Behaviour under the service's Jackson configuration

### 7.1 Serialization

The generated annotations are chosen so the JSON does not depend on the consuming `ObjectMapper` for correctness: explicit `@JsonInclude(NON_NULL)` per record, `@JsonProperty` on enum constants instead of relying on `name()`, `@JsonProperty` only where the Java name differs from the wire name. Under the service's configuration (`non-null`, unknown properties ignored, `JsonNullableModule`, strict boolean coercion) the generated records produce and accept the same JSON as the current DTOs. §9.2 tests this with the service's settings.

### 7.2 Enums

The current code serializes domain enums by `name()`, with constant names chosen to match the wire (`cTrader`). Generated enums use conventional constant names and carry the wire value in `@JsonProperty`, so the wire stays identical while Java code reads `ServerType.C_TRADER`. Mappers convert generated enums to domain enums with MapStruct `@ValueMapping` or `Enum.valueOf(other.name())`-style helpers that the generator can emit on request (`enumConverters: true`, off by default so the artifact never depends on the service's types). The contract's `ServerTypeEnum` also lists `FIX_TAKER`, which the domain enum lacks; the mapper compile error makes such drift visible (§10.1).

### 7.3 Validation

`beanValidation: off` is the default because the service validates programmatically and returns specific `ErrorType` codes with parameters, which the contract documents (`CpFieldRequired`, `CpFieldLengthInvalid`, …). Hibernate Validator annotations on the request records would be triggered by `@Valid` on resource parameters and would produce the generic `VALIDATION_ERROR_INVALID_REQUEST` through `ConstraintViolationExceptionHandler` instead. `structural` (only `@NotNull` and `@Valid`) is safe for endpoints whose `@Valid` parameters already expect it; `full` is for new services or Java clients.

## 8. JAX-RS interfaces

### 8.1 Server interfaces

With `interfaces: server`, the artifact contains one interface per resource folder with the contract's paths, methods, media types and parameters:

```java
@Path("/api/v1/core/symbols")
public interface CoreSymbolsApi {
    /** Get Symbols */
    @GET
    @Produces(MediaType.APPLICATION_JSON)
    GetApiV1CoreSymbolsResponse getApiV1CoreSymbols(@BeanParam GetApiV1CoreSymbolsParams params);

    /** Delete Symbol */
    @DELETE @Path("/{symbol_id}")
    void deleteApiV1CoreSymbol(@PathParam("symbol_id") String symbolId, @HeaderParam("tenant-id") String tenantId);
}
```

- Operations with more than three query or header parameters get a generated `@BeanParam` class (`GetApiV1CoreSymbolsParams`), a mutable class with annotated fields, which is what the service's current filter classes (`CoreSymbolsFilter`) are. Fewer parameters are method parameters.
- The success status comes from the contract: `201` operations carry Quarkus REST's `@ResponseStatus(201)` when the artifact targets Quarkus REST (`serverFlavor: quarkus-rest`, the default here), or return `Response` for plain Jakarta REST.
- Security is **not** in the interface: the contract only says which scheme applies; roles are the service's business rules. The implementing resource keeps `@RolesAllowed` on its methods.
- The resource implements the interface. It cannot add parameters to the interface's methods, so `@Context SecurityIdentity securityIdentity` moves from a method parameter to an injected field (`@Inject SecurityIdentity`, request-scoped in Quarkus). This is a mechanical change per resource.
- Whether Quarkus REST picks up JAX-RS annotations from an interface in a dependency jar depends on the Jandex index, which the artifact ships (JG-06); the service's build must index the dependency, as it already does for `control-plane-grpc`. This must be confirmed in milestone J2 (§13).

### 8.2 What the interfaces buy

A resource that implements `CoreSymbolsApi` fails to compile when the contract changes a path parameter, a body type or a return type, or adds an operation to the folder. That is the missing contract check of §2. Operations the service deliberately does not implement (the deprecated `/api/v1/clients*` operations, §10.1) are listed in `excludeOperations`, or the resource implements them with a `501` response.

### 8.3 Uploads, downloads and non-JSON bodies

| Contract | Interface signature |
| --- | --- |
| `multipart/form-data` with a `format: binary` part (16) | `@Consumes(MULTIPART_FORM_DATA)`, `@FormParam("file") InputStream file` plus one `@FormParam` per other part, as the service does today |
| `text/csv` response (14) | `@Produces("text/csv")`, returns `Response` (the service sets `Content-Disposition`) |
| `application/octet-stream` response (2) | `@Produces(APPLICATION_OCTET_STREAM)`, returns `Response` |
| `application/x-www-form-urlencoded` (1) | `@Consumes(APPLICATION_FORM_URLENCODED)`, `@FormParam` per property |

### 8.4 Client interfaces

With `interfaces: client` (off for cBridge), the artifact also contains MicroProfile REST client interfaces (`@RegisterRestClient(configKey = "control-plane-rest")`) with the same signatures, for Java services that call the API. No Java service calls `/api/v1` today; warehouse calls only the internal state endpoint, which is not in this contract.

## 9. Build, versioning and publishing

### 9.1 The contract repository's build

`control-plane-rest` gets a `pom.xml` modelled on `control-plane-grpc`'s: packaging `jar`, the Quarkus BOM import, `distributionManagement` for `cbridge-snapshots` and `cbridge-release`, the Jandex plugin, plus the generation steps:

| Phase | Plugin | Step |
| --- | --- | --- |
| `initialize` | `frontend-maven-plugin` | Installs the pinned Node.js and aspec versions into `target/`, so neither developers nor the CI image need them installed |
| `generate-sources` | `frontend-maven-plugin` (`npx` goal) | `aspec check --strict`, `aspec bundle --verify`, `aspec generate java --out target/generated-sources/aspec`; the directory is added as a source root |
| `compile` | `maven-compiler-plugin` | Java 21, record-builder processor |
| `process-classes` | `jandex-maven-plugin` | `META-INF/jandex.idx` |
| `test` | `maven-surefire-plugin` | Generated round-trip tests (§9.2) |
| `package` | `maven-source-plugin`, `maven-javadoc-plugin` | Sources and Javadoc jars |

Generated sources are never committed; the tree is the only source, as `protos/` is for the gRPC artifact. `./mvnw install` in the contract repository installs the artifact locally for a service branch that needs an unreleased contract change.

The pipeline includes `protocol.yml` from `cbridge/devops/gitlab-pipelines`, like `control-plane-grpc`. The ASpec MR jobs of HLD §9.3 (check, bundle, review) are added in front of it; the Maven build repeats `check --strict` so a local `install` cannot publish an unchecked contract.

### 9.2 Tests generated into the artifact

- **Examples round-trip:** every example in the bundle is deserialized into its generated class with an `ObjectMapper` configured like the service's (`NON_NULL`, unknown properties ignored, `JsonNullableModule`) and serialized again; the result must be JSON-equal to the example (JG-006). This checks every mapping decision, including deduction, against real payloads.
- **Deduction:** for each typed union, one example per member must deserialize to that member's record.
- **Compilation** of the interfaces against Jakarta REST, which catches invalid parameter combinations.

### 9.3 Versioning

`control-plane-grpc` is versioned by git tags (`1.0.4`, `1.0.5`) with a `SNAPSHOT` version in the pom, and its CHANGELOG tracks the protocol version separately. This artifact does the same, and adds one check (decision J-6):

- The version is the git tag, applied by the shared pipeline (assumed to work as for `control-plane-grpc`; to be confirmed against `protocol.yml`, which was not available for this analysis).
- A `version-check` job compares the bundle at the new tag with the bundle inside the previous release (`META-INF/aspec/…`) using aspec's change classifier (HLD §7.1): a breaking API change requires a major bump, an added operation or optional field a minor bump. Changes that are breaking only for Java also require a major bump: a class rename (from a copy-group split, JG-002, or a changed `x-codegen-name`), a changed composition mapping, a changed type option.
- `CHANGELOG.md` follows the gRPC repository's format (one section per version, subsections Breaking, Added, Changed, Removed, Clarified, Packaging & layout); the generator drafts the entries from the classification for the author to edit.

### 9.4 Consumption

```xml
<properties>
    <cbridge.protocol.control-plane-rest.version>1.0.0</cbridge.protocol.control-plane-rest.version>
</properties>
<dependency>
    <groupId>com.cbridge.protocol</groupId>
    <artifactId>control-plane-rest</artifactId>
    <version>${cbridge.protocol.control-plane-rest.version}</version>
</dependency>
```

Only `incoming/rest`, `incoming/mapper` and tests import `cp.rest.v1`, mirroring how only `incoming/grpc` imports `cp.net.v2`.

## 10. Replacing the DTOs in the Control Plane

The replacement is a refactoring of the REST edge. The project's layering (`incoming → business → api ← storage`) already says that DTOs stay in `incoming` and that business code works on `model/valueobjects`; the current leakage (DTOs in 79 `business/` files, domain types as REST payloads) is what makes a pure swap impossible, and fixing it is part of the migration.

### 10.1 Before the first artifact: align contract and code

The analysis found drift that the generated code will surface as compile errors, so it is cheaper to fix first:

| Drift | Resolution |
| --- | --- |
| `/api/v1/clients*` (3 paths, partly deprecated) are in the contract but not implemented | Remove them from the contract, or list them in `excludeOperations` until they are implemented |
| `/api/v1/admin/*` and `/internal/*` are implemented but not in the contract | Out of scope now; their DTOs (about 70 admin, 33 internal) stay hand-written. Later: separate ASpec trees (`control-plane-admin-rest`, `control-plane-internal-rest`) with their own artifacts |
| Enum drift (`ServerTypeEnum.FIX_TAKER` in the contract only) | Decide which side is right; the mapper will not compile until the enums agree or the mapping is explicit |
| Unions that have a real tag in the service (external-reporting server `type` next to `parameters`) | Restructure the contract so the tag is inside the union and add a `discriminator`, then map it `typed` |
| Two open contract errors (SC-013 default above maximum, OA-001 invalid `format` on `CookieToken`) | Fix before the first release; `check --strict` blocks the artifact build otherwise |

### 10.2 Scope

| Group | Count | Replaced by |
| --- | --- | --- |
| Client-API DTOs under `incoming/dto/` (all subpackages except `tenant`, `internal`, `warehouse`, `gateway`, `dashboard`, `client/admin`) | about 180 | Generated models |
| Domain types returned or accepted directly by resources (`CoreSymbolsWithPagination`, `CreateCoreSymbol`, `UpdateLPSymbol`, `CoreAssets`, `Schedules`, …) | about 40 | Generated models plus new mapper methods; the domain types stay in `model/` for business code |
| Parameter-holder classes (`CoreSymbolsFilter`, `LpSymbolsFilterDto`, …) | 5 | Generated `@BeanParam` classes (§8.1) |
| `ErrorResponseDto`, `ImportErrorResponse`, exception mappers, `ErrorType` | — | Kept (§6.8) |
| Admin, internal, tenant-template, outgoing DTOs | about 120 | Kept |

### 10.3 Steps, one resource folder at a time

1. **Name mapping.** For each generated class that replaces an existing DTO, either set `x-codegen-name` in the contract to the current class name, or rename in the service. Keeping names makes the diff small; the generated package differs anyway.
2. **Swap imports** in `incoming/rest` and `incoming/mapper` from `com.cbridge.incoming.dto.<x>` to `cp.rest.v1.model.<segment>`; delete the hand-written DTO.
3. **Mappers.** MapStruct mappers retarget to the generated records (constructor-based mapping of records works unchanged); enum mappings are added where the DTO used a domain enum; `unmappedTargetPolicy = ERROR` lists any property the old DTO lacked, which is contract drift to resolve.
4. **Business leakage.** Where a use case or validator takes a DTO (for example `LinkStreamToServerUseCase.process(LinkStreamToServerRequest)`), the resource maps the generated request to a value object first, and the use case takes the value object. Validators that inspect DTO fields (`ServerStreamValidator`) move to value objects in the same step. This is the largest part of the work and follows the project's own architecture rules.
5. **Implement the interface** (§8) and move `SecurityIdentity` to field injection.
6. **Tests.** REST-assured tests that build bodies or extract responses with DTO classes switch to the generated classes, so tests assert against the contract's types. Tests of the tenant import/export flow (project `CLAUDE.md`, tenant provisioning impact) are run for every step that touches a tenant-scoped entity.

Composition mapping during migration: keep `flat` (drop-in, identical JSON, business code unchanged), then switch individual unions to `typed` via `typedCompositions` together with the business code that consumes them, replacing null checks with pattern matching. Each switch is a major version of the artifact (§9.3) and a local change in the service.

### 10.4 OpenAPI served by the service

After migration the service should publish the contract, not an inference from its code. Quarkus SmallRye OpenAPI can serve a static document and turn off annotation scanning (`mp.openapi.scan.disable=true` with a static `META-INF/openapi.yaml`). The artifact ships the bundle under `META-INF/aspec/`; the service's build copies it to its own `META-INF/openapi.yaml` (maven-dependency-plugin `unpack`), so `/q/openapi` and Swagger UI show exactly the published contract. Serving it directly from the dependency jar may also work and should be tried first in J2.

## 11. Alternatives

| Option | Assessment |
| --- | --- |
| openapi-generator (`jaxrs-spec` with `interfaceOnly`, `useJakartaEe`, or the `java` client generators) | The standard choice, with a Maven plugin. Its OpenAPI 3.1 support is documented as partial, and `oneOf`/`anyOf` without a discriminator produce weak models (wrapper classes or `Object`); it has no notion of the tree's copy groups, so cBridge would get 201 nominal classes; it generates POJOs rather than records with record-builder builders; naming and output layout follow its templates. Customizing templates for records, deduction and copy collapsing is possible but becomes a fork to maintain |
| Keep hand-written DTOs and add a contract test (compare the SmallRye-inferred document with the bundle) | Cheapest; catches drift after the fact, not at compile time, and the inferred document lacks the contract's compositions, so the comparison would be noisy |
| **aspec Java emitter over the shared intermediate model (chosen)** | Same OpenAPI interpretation as the TS package; copy groups collapsed from tree information only aspec has; records, builders and deduction as the service needs; versioning with the same change classifier |

The openapi-generator assessment is based on its documentation and must be confirmed on the cBridge bundle in milestone J1 before the decision is final; if it handles the cBridge compositions acceptably with modest template changes, it becomes the emitter behind the same configuration and pipeline.

## 12. Decisions proposed

| ID | Decision |
| --- | --- |
| J-1 | The Java artifact is generated in and published from the contract repository, like `control-plane-grpc`; generated sources are not committed |
| J-2 | The generator bundle can carry `x-aspec-origin` and `x-aspec-copyGroup` annotations for code generators |
| J-3 | Identical copy groups collapse into one class; drifted groups split with a warning and a major version |
| J-4 | `oneOf`/`anyOf` default to `flat` for migration; `typed` (sealed interfaces with deduction) is the target and is enabled per schema |
| J-5 | Bean Validation annotations are off by default; validation stays in the service's business validators |
| J-6 | Artifact versions are git tags; a breaking API or Java change requires a major version, checked in CI |
| J-7 | The service's resources implement generated JAX-RS interfaces; security annotations stay in the service |
| J-8 | `x-codegen-name` on schemas and operations controls generated names in both the Java and TS packages |

## 13. Open questions and delivery

**Open questions**

- Does `protocol.yml` version artifacts from git tags, and can it run a Node-based generation step through `frontend-maven-plugin` without changes?
- Should the admin and internal APIs get their own ASpec trees now, so the whole `incoming/dto` package can be replaced, or after the client API migration?
- `uuid` as `String` (current code) or `UUID` (stricter, a larger mapper change)?
- Should the error envelope become generated (`ErrorEnvelope`) in the service, with `ErrorType` building it?

**Delivery plan**

| Milestone | Content |
| --- | --- |
| J1 | Bundle annotations (J-2); Java emitter for objects, enums, `allOf`, `flat` unions, copy collapsing; confirm the openapi-generator assessment on the cBridge bundle |
| J2 | `pom.xml` and pipeline in `control-plane-rest`; first snapshot; round-trip tests; server interfaces for one resource folder (`core/symbols`), including the Jandex and static OpenAPI checks in the service |
| J3 | `typed` unions with deduction and custom deserializers; scalar unions; `JsonNullable`; version check job |
| J4 | Control Plane migration, folder by folder (§10.3), starting with folders without leakage into `business/` |
| J5 | Remaining folders; static OpenAPI in the service; optional REST client interfaces |
