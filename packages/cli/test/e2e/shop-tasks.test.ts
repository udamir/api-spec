/**
 * S1–S3 of the e2e scenario (test/e2e/SCENARIO.md): five tasks branched from the S0 commit, merged through a merge queue,
 * and the release reports after it. Pending until `migration`, `fix --write`, `prepare`, `rebase`/`conflicts`/
 * `resolve`, `diff` and `changelog` land; each entry names a scenario step so the implementation fills them in place
 * (with `runBaseline` from `support/baseline.ts` as the starting point and golden files under `golden/s2`, `golden/s3`).
 */
import { describe, it } from 'vite-plus/test';

describe('S1: five tasks branch from the same master commit', () => {
  it.todo('S1 cuts the branches SHOP-101 … SHOP-105 from the S0 commit before any of them merges');
  it.todo(
    'S1 T1 SHOP-101: hand-edited migration adds optional Order.trackingNumber, excluded from the createOrder request projection',
  );
  it.todo('S1 T1 SHOP-101: fix --write fixes the two imported lint findings (OA-011, SC-004) through the migration');
  it.todo(
    'S1 T2 SHOP-102: GET /api/v1/stock/{sku}/history and the type StockMovementKind written in the tree, then migration capture',
  );
  it.todo(
    'S1 T3 SHOP-103: Customer.loyaltyTier (inline in schemas/Order.yaml) and Order.note description "Delivery instructions" by capture',
  );
  it.todo(
    'S1 T4 SHOP-104: Order.note description "Free-text customer comment" and Warehouse.zip → postalCode by capture --rename',
  );
  it.todo(
    'S1 T5 SHOP-105: a captured $ref to ../../schemas/Missing.yaml#/v1.0 fails check with RF-002 at its file and pointer',
  );
  it.todo(
    'S1 T5 SHOP-105: RV-015, SC-010 and a Redocly violation are listed by check --report json,md,sarif; fix --plan shows the fixable ones',
  );
  it.todo(
    'S1 T5 SHOP-105: an uncaptured edit of a generated file is RV-016; migration apply refuses; apply --discard restores it',
  );
  it.todo(
    'S1 T5 SHOP-105: customerEmail required in POST /api/v1/orders stops apply with RV-006; a new POST /api/v2/orders and deprecated v1 pass',
  );
});

describe('S2: merge queue', () => {
  it.todo('S2.1 each open branch fetches and reads migration status --report json (state and next)');
  it.todo('S2.2 prepare --target origin/master is clean or RV-009 with next: aspec rebase');
  it.todo(
    'S2.3 rebase --target origin/master finishes alone (exit 0) or stops with conflicts (exit 7) resolved by conflicts, resolve and rebase --continue',
  );
  it.todo(
    'S2.4 .aspec/mr/ holds diff.md, changelog.md, check.md and mr.md; diff.md and mr.md match the golden files; diff.json has the expected verdict',
  );
  it.todo(
    'S2.5 git merge --no-ff of the prepared branch merges without textual conflicts through the driver and is pushed',
  );
  it.todo('S2.6 on master check --strict and bundle --verify pass after every merge');
  it.todo('S2.7 the queue re-runs steps 1–3 for every open branch after each merge; only T4 needs a person, once');
});

describe('S3: after the queue', () => {
  it.todo('S3 migrations.yaml lists SHOP-101 … SHOP-105 in merge order');
  it.todo('S3 check --verify-history replays from the init commit to the tree');
  it.todo(
    'S3 diff --base v1.0.0 --report md,json matches the golden release report: 2 endpoints added, 1 deprecated, no breaking change',
  );
  it.todo('S3 changelog --from v1.0.0 matches the golden changelogs, also --by endpoint and --by model');
  it.todo('S3 a plain git merge of a stale branch leaves generated content that check reports as RV-016');
  it.todo(
    'S3 the whole scenario run twice with other TZ and LC_ALL gives byte-identical files and reports (SHAs normalized)',
  );
});
