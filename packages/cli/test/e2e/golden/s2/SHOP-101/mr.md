## aspec MR report

**Non-breaking: 0 endpoints added, 0 removed, 5 changed (0 deprecated).** Validation: passed (E 0, N 0, W 0, I 0).

### Migration `SHOP-101`: `Order tracking number`

- `schemas/Order.yaml`: `add /properties/trackingNumber`
- `api/orders/createOrder.yaml`: `add /requestBody/content/application~1json/schema/properties`
- `api/products/deleteProduct.yaml`: `add /summary`

### API diff

#### 3. Policy and provenance

None.

#### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `schemas/Order.yaml` | `v1.0` → `v1.1` | revision | 4 |

##### `schemas/Order.yaml`

- `trackingNumber`: added (non-breaking)
- Recorded by `SHOP-101` (`v1.1`): `add /properties/trackingNumber`
- Reaches 4: `createOrder`, `getOrder`, `listOrders`, `updateOrder`
- Cascade: 4 endpoint files moved their reference: `api/orders/createOrder.yaml`, `api/orders/getOrder.yaml`, `api/orders/listOrders.yaml`, `api/orders/updateOrder.yaml`

#### 5. Copy groups and response groups

None.

#### 6. Endpoints

##### `DELETE /api/v1/products/{sku}` (`deleteProduct`): changed, documentation

- `summary`: added (documentation)
- Revisions: `v1.1` (`SHOP-101`)

##### `GET /api/v1/orders` (`listOrders`): changed, non-breaking

- response `200` → `items[]` → `trackingNumber`: added (non-breaking)
- Revisions: `v1.1` (`SHOP-101`)

##### 2 endpoints: `GET /api/v1/orders/{orderId}` (`getOrder`), `PATCH /api/v1/orders/{orderId}` (`updateOrder`): changed, non-breaking

- response `200` → `trackingNumber`: added (non-breaking)
- Revisions: `getOrder` `v1.1` (`SHOP-101`), `updateOrder` `v1.1` (`SHOP-101`)

##### `POST /api/v1/orders` (`createOrder`): changed, non-breaking

- request → `trackingNumber`: excluded (non-breaking)
- response `201` → `trackingNumber`: added (non-breaking)
- Revisions: `v1.1` (`SHOP-101`)

#### 7. Renames and moves

None.

#### 8. Decisions

None.

### Changelog entry

- non-breaking: `GET /api/v1/orders` (`listOrders`) changed, now `v1.1`
  - response `200` → `items[]` → `trackingNumber`: added (non-breaking)
- non-breaking: `GET /api/v1/orders/{orderId}` (`getOrder`) changed, now `v1.1`
  - response `200` → `trackingNumber`: added (non-breaking)
- non-breaking: `PATCH /api/v1/orders/{orderId}` (`updateOrder`) changed, now `v1.1`
  - response `200` → `trackingNumber`: added (non-breaking)
- non-breaking: `POST /api/v1/orders` (`createOrder`) changed, now `v1.1`
  - request → `trackingNumber`: excluded (non-breaking)
  - response `201` → `trackingNumber`: added (non-breaking)
- documentation: `DELETE /api/v1/products/{sku}` (`deleteProduct`) changed, now `v1.1`
  - `summary`: added (documentation)
- Model `schemas/Order.yaml`: `v1.0` → `v1.1` (revision)

### Validation

- Status: passed, exit 0
- Findings: E 0, N 0, W 0, I 0
- Full report: [full report](check.md)
