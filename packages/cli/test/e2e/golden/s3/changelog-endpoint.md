## Changelog by endpoint

From `v1.0.0` to `HEAD`.

### `DELETE /api/v1/products/{sku}` (`deleteProduct`)

- `v1.1` `SHOP-101`: `Order tracking number` (documentation)

### `GET /api/v1/orders` (`listOrders`)

- `v1.1` `SHOP-101`: `Order tracking number` (non-breaking)
- `v1.2` `SHOP-103`: `Customer loyalty tier and delivery instructions` (non-breaking)

### `GET /api/v1/orders/{orderId}` (`getOrder`)

- `v1.1` `SHOP-101`: `Order tracking number` (non-breaking)
- `v1.2` `SHOP-103`: `Customer loyalty tier and delivery instructions` (non-breaking)

### `GET /api/v1/stock/{sku}/history` (`getStockHistory`)

- `v1.0` `SHOP-102`: `Stock movement history` (non-breaking)

### `PATCH /api/v1/orders/{orderId}` (`updateOrder`)

- `v1.1` `SHOP-101`: `Order tracking number` (non-breaking)
- `v1.2` `SHOP-103`: `Customer loyalty tier and delivery instructions` (non-breaking)

### `POST /api/v1/orders` (`createOrder`)

- Superseded by `createOrderV2`
- `v1.1` `SHOP-101`: `Order tracking number` (non-breaking)
- `v1.2` `SHOP-103`: `Customer loyalty tier and delivery instructions` (non-breaking)
- `v1.3` `SHOP-105`: `Order confirmations need an e-mail address` (non-breaking)

### `POST /api/v2/orders` (`createOrderV2`)

- New version of `createOrder`
- `v1.0` `SHOP-105`: `Order confirmations need an e-mail address` (non-breaking)
