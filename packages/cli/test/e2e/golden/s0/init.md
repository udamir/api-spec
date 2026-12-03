### aspec init: passed

27 findings: E 0, N 0, W 0, I 27. Exit 0 (success).

<details><summary>Findings</summary>

- **I** IT\-004 no file: The input was converted to OpenAPI 3.1 with 17 conversion\(s\). Fix (manual): None; review the conversions listed in the report.
  - actual `{"source":"3.0.3","byRule":{"C30-07":4,"C30-06":1,"C30-02":11,"C30-01":1}}`
- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/BankPayment`
  - actual:

    ~~~
    {
      "component": "BankPayment",
      "mode": "shared",
      "placement": "shared",
      "reach": [
        "createOrderPayment",
        "listOrderPayments"
      ],
      "users": [
        "Payment"
      ],
      "reason": "discriminator mapping target"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/CancelRequest`
  - actual:

    ~~~
    {
      "component": "CancelRequest",
      "mode": "shared",
      "placement": "inline",
      "reach": [
        "cancelOrder"
      ],
      "users": [
        "cancelOrder"
      ],
      "reason": "one user"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/CardPayment`
  - actual:

    ~~~
    {
      "component": "CardPayment",
      "mode": "shared",
      "placement": "shared",
      "reach": [
        "createOrderPayment",
        "listOrderPayments"
      ],
      "users": [
        "Payment"
      ],
      "reason": "discriminator mapping target"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Currency`
  - actual:

    ~~~
    {
      "component": "Currency",
      "mode": "shared",
      "placement": "type",
      "reach": [
        "createOrder",
        "createOrderPayment",
        "createProduct",
        "getOrder",
        "getProduct",
        "listOrderPayments",
        "listOrders",
        "listProducts",
        "updateOrder",
        "updateProduct"
      ],
      "users": [
        "Money"
      ],
      "reason": "enum"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Customer`
  - actual:

    ~~~
    {
      "component": "Customer",
      "mode": "shared",
      "placement": "inline",
      "reach": [
        "createOrder",
        "getOrder",
        "listOrders",
        "updateOrder"
      ],
      "users": [
        "Order"
      ],
      "reason": "one user"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/CustomerAccount`
  - actual:

    ~~~
    {
      "component": "CustomerAccount",
      "mode": "shared",
      "placement": "shared",
      "reach": [
        "createCustomer",
        "getCustomer",
        "listCustomers",
        "updateCustomer"
      ],
      "users": [
        "createCustomer",
        "getCustomer",
        "listCustomers",
        "updateCustomer"
      ],
      "reason": "two or more users"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/CustomerPage`
  - actual:

    ~~~
    {
      "component": "CustomerPage",
      "mode": "shared",
      "placement": "inline",
      "reach": [
        "listCustomers"
      ],
      "users": [
        "listCustomers"
      ],
      "reason": "one user"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Error`
  - actual:

    ~~~
    {
      "component": "Error",
      "mode": "shared",
      "placement": "error",
      "reach": [
        "adjustStock",
        "cancelOrder",
        "createCustomer",
        "createOrder",
        "createOrderPayment",
        "createProduct",
        "deleteCustomer",
        "deleteProduct",
        "getCustomer",
        "getOrder",
        "getProduct",
        "getStockLevel",
        "listCustomers",
        "listOrderPayments",
        "listOrders",
        "listProducts",
        "listStockLevels",
        "updateCustomer",
        "updateOrder",
        "updateProduct"
      ],
      "users": [
        "adjustStock",
        "cancelOrder",
        "createCustomer",
        "createOrder",
        "createOrderPayment",
        "createProduct",
        "deleteCustomer",
        "deleteProduct",
        "getCustomer",
        "getOrder",
        "getProduct",
        "getStockLevel",
        "listCustomers",
        "listOrderPayments",
        "listOrders",
        "listProducts",
        "listStockLevels",
        "updateCustomer",
        "updateOrder",
        "updateProduct"
      ],
      "reason": "error responses only"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Money`
  - actual:

    ~~~
    {
      "component": "Money",
      "mode": "shared",
      "placement": "shared",
      "reach": [
        "createOrder",
        "createOrderPayment",
        "createProduct",
        "getOrder",
        "getProduct",
        "listOrderPayments",
        "listOrders",
        "listProducts",
        "updateOrder",
        "updateProduct"
      ],
      "users": [
        "BankPayment",
        "CardPayment",
        "Order",
        "Product"
      ],
      "reason": "reference siblings"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Order`
  - actual:

    ~~~
    {
      "component": "Order",
      "mode": "shared",
      "placement": "shared",
      "reach": [
        "createOrder",
        "getOrder",
        "listOrders",
        "updateOrder"
      ],
      "users": [
        "createOrder",
        "getOrder",
        "listOrders",
        "updateOrder"
      ],
      "reason": "reference siblings"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/OrderId`
  - actual:

    ~~~
    {
      "component": "OrderId",
      "mode": "shared",
      "placement": "type",
      "reach": [
        "cancelOrder",
        "createOrder",
        "createOrderPayment",
        "getOrder",
        "listOrderPayments",
        "listOrders",
        "updateOrder"
      ],
      "users": [
        "Order",
        "cancelOrder",
        "createOrderPayment",
        "getOrder",
        "listOrderPayments",
        "updateOrder"
      ],
      "reason": "simple type"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/OrderLine`
  - actual:

    ~~~
    {
      "component": "OrderLine",
      "mode": "shared",
      "placement": "inline",
      "reach": [
        "createOrder",
        "getOrder",
        "listOrders",
        "updateOrder"
      ],
      "users": [
        "Order"
      ],
      "reason": "one user"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/OrderPage`
  - actual:

    ~~~
    {
      "component": "OrderPage",
      "mode": "shared",
      "placement": "inline",
      "reach": [
        "listOrders"
      ],
      "users": [
        "listOrders"
      ],
      "reason": "one user"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/OrderStatus`
  - actual:

    ~~~
    {
      "component": "OrderStatus",
      "mode": "shared",
      "placement": "type",
      "reach": [
        "createOrder",
        "getOrder",
        "listOrders",
        "updateOrder"
      ],
      "users": [
        "Order",
        "listOrders"
      ],
      "reason": "enum"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/OrderUpdate`
  - actual:

    ~~~
    {
      "component": "OrderUpdate",
      "mode": "shared",
      "placement": "inline",
      "reach": [
        "updateOrder"
      ],
      "users": [
        "updateOrder"
      ],
      "reason": "one user"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Payment`
  - actual:

    ~~~
    {
      "component": "Payment",
      "mode": "shared",
      "placement": "shared",
      "reach": [
        "createOrderPayment",
        "listOrderPayments"
      ],
      "users": [
        "createOrderPayment",
        "listOrderPayments"
      ],
      "reason": "two or more users"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Product`
  - actual:

    ~~~
    {
      "component": "Product",
      "mode": "shared",
      "placement": "shared",
      "reach": [
        "createProduct",
        "getProduct",
        "listProducts",
        "updateProduct"
      ],
      "users": [
        "createProduct",
        "getProduct",
        "listProducts",
        "updateProduct"
      ],
      "reason": "two or more users"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/ProductPage`
  - actual:

    ~~~
    {
      "component": "ProductPage",
      "mode": "shared",
      "placement": "inline",
      "reach": [
        "listProducts"
      ],
      "users": [
        "listProducts"
      ],
      "reason": "one user"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Sku`
  - actual:

    ~~~
    {
      "component": "Sku",
      "mode": "shared",
      "placement": "type",
      "reach": [
        "adjustStock",
        "createOrder",
        "createProduct",
        "deleteProduct",
        "getOrder",
        "getProduct",
        "getStockLevel",
        "listOrders",
        "listProducts",
        "listStockLevels",
        "updateOrder",
        "updateProduct"
      ],
      "users": [
        "Order",
        "Product",
        "StockLevel",
        "adjustStock",
        "deleteProduct",
        "getProduct",
        "getStockLevel",
        "updateProduct"
      ],
      "reason": "simple type"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/StockAdjustment`
  - actual:

    ~~~
    {
      "component": "StockAdjustment",
      "mode": "shared",
      "placement": "inline",
      "reach": [
        "adjustStock"
      ],
      "users": [
        "adjustStock"
      ],
      "reason": "one user"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/StockLevel`
  - actual:

    ~~~
    {
      "component": "StockLevel",
      "mode": "shared",
      "placement": "shared",
      "reach": [
        "adjustStock",
        "getStockLevel",
        "listStockLevels"
      ],
      "users": [
        "adjustStock",
        "getStockLevel",
        "listStockLevels"
      ],
      "reason": "two or more users"
    }
    ~~~

- **I** IT\-005 no file: Placement of an input component. Fix (manual): None; compare modes with \-\-dry\-run before the init commit.
  - pointer `/components/schemas/Warehouse`
  - actual:

    ~~~
    {
      "component": "Warehouse",
      "mode": "shared",
      "placement": "public",
      "reach": [],
      "users": [],
      "reason": "unreached"
    }
    ~~~

- **I** RF\-005 `test/fixtures/shop/openapi.yaml`: Annotation keywords next to $ref are kept. Fix (manual): Re\-run with \-\-ref\-siblings keep if the validation siblings were intended.
  - pointer `/components/schemas/Order/properties/id`
  - actual `["readOnly"]`
- **I** RF\-005 `test/fixtures/shop/openapi.yaml`: Annotation keywords next to $ref are kept. Fix (manual): Re\-run with \-\-ref\-siblings keep if the validation siblings were intended.
  - pointer `/components/schemas/Order/properties/status`
  - actual `["readOnly"]`
- **I** RF\-005 `test/fixtures/shop/openapi.yaml`: Annotation keywords next to $ref are kept. Fix (manual): Re\-run with \-\-ref\-siblings keep if the validation siblings were intended.
  - pointer `/components/schemas/Order/properties/total`
  - actual `["description","readOnly"]`
- **I** RF\-005 `test/fixtures/shop/openapi.yaml`: Annotation keywords next to $ref are kept. Fix (manual): Re\-run with \-\-ref\-siblings keep if the validation siblings were intended.
  - pointer `/paths/~1api~1v1~1orders/post/requestBody/content/application~1json/schema`
  - actual `["description"]`

</details>
