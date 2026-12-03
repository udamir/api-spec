## aspec MR report

**No API change.** Validation: passed (E 0, N 0, W 0, I 0).

### Migration `SHOP-104`: `Customer comment and warehouse postal code`

- `schemas/Warehouse.yaml`: `rename /properties/zip to postalCode`

### API diff

#### 3. Policy and provenance

None.

#### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `schemas/Warehouse.yaml` | `v1.0` → `v2.0` | **major**, code owner | 0 |

##### `schemas/Warehouse.yaml`

- `postalCode`: added (non-breaking)
- `zip`: removed (request **breaking**, response non-breaking)
- Recorded by `SHOP-104` (`v2.0`): `rename /properties/zip to postalCode`

#### 5. Copy groups and response groups

None.

#### 6. Endpoints

None.

#### 7. Renames and moves

None.

#### 8. Decisions

- `SHOP-104` `454ce909bb84` (K1) `schemas/Order.yaml` `/properties/note/description`: took the target's value (no API change); the target's change came from `SHOP-103`

### Changelog entry

- Model `schemas/Warehouse.yaml`: `v1.0` → `v2.0` (major)
- Resolution: `SHOP-104` `454ce909bb84` (K1) `schemas/Order.yaml` `/properties/note/description`: took the target's value (no API change); the target's change came from `SHOP-103`

### Validation

- Status: passed, exit 0
- Findings: E 0, N 0, W 0, I 0
- Full report: [full report](check.md)
