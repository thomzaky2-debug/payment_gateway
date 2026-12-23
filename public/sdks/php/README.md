# nilepay/php

Run `composer install` in this directory or publish this package to your private Composer registry. Create checkouts from PHP server code with a saved idempotency key. Verify raw webhook bytes and store `X-Instapay-Event-Id` before an order is fulfilled.


## Vodafone Cash Support

To create a Vodafone Cash checkout, pass `paymentMethod => 'VODAFONE_CASH'` and `senderPhone`:

```php
$session = $nilepay->checkout->create([
  'amountEgp' => 150,
  'paymentMethod' => 'VODAFONE_CASH',
  'senderPhone' => '01062090731',
  'note' => 'Order #1024',
]);
```

Or pass `'paymentMethod' => 'CUSTOMER_CHOICE'` to let the customer choose between InstaPay and Vodafone Cash on the hosted checkout page.
