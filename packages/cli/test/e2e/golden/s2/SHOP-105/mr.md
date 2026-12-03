## aspec MR report

**Non-breaking: 1 endpoint added, 0 removed, 1 changed (1 deprecated).** Validation: passed (E 0, N 0, W 0, I 0).

### Migration `SHOP-105`: `Order confirmations need an e-mail address`

- `api/orders/createOrder.yaml`: `add /deprecated`, `add /responses/409`
- `api/orders/createOrderV2.yaml`: `new from api/orders/createOrder.yaml`, `update /x-aspec-endpoint`, `add /requestBody/content/application~1json/schema/required`

### API diff

#### 3. Policy and provenance

None.

#### 4. Models

None.

#### 5. Copy groups and response groups

##### Response group `BadRequest`

- Added (1): `createOrderV2` `/responses/400`

#### 6. Endpoints

##### `POST /api/v1/orders` (`createOrder`): deprecated, non-breaking

- Superseded by `createOrderV2`
- response `409`: added (non-breaking)
- Revisions: `v1.3` (`SHOP-105`)

##### `POST /api/v2/orders` (`createOrderV2`): added, non-breaking

- New version of `createOrder`
- Against `createOrder`: request: required `customerEmail` added (**breaking**)
- Groups: `BadRequest`
- Revisions: `v1.0` (`SHOP-105`)

#### 7. Renames and moves

None.

#### 8. Decisions

None.

### Changelog entry

- non-breaking: `POST /api/v1/orders` (`createOrder`) deprecated, now `v1.3`, superseded by `createOrderV2`
  - response `409`: added (non-breaking)
- non-breaking: `POST /api/v2/orders` (`createOrderV2`) added, now `v1.0`, new version of `createOrder`
  - Against `createOrder`: request: required `customerEmail` added (**breaking**)
- New endpoint versions: `POST /api/v2/orders` (`createOrderV2`) supersedes `createOrder`
- Deprecated: `POST /api/v1/orders`

### Validation

- Status: passed, exit 0
- Findings: E 0, N 0, W 0, I 0
- Full report: [full report](check.md)
