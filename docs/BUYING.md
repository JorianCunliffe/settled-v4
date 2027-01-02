# Member buying release

The application is safe to stage without the buying schema. No migration runs on deploy. Leave all BUYING_ switches unset. A disabled API returns 503 membership_unavailable with a request ID and private, no-store caching.

## Checkpoints

Each row identifies the implementation and the strongest local evidence or remaining activation constraint. A T number refers to a synthetic exercise. Provider acceptance requires separate evidence.

|ID|Scope|Evidence and limitations|
|---|---|---|
|F01|Legacy login routing and preserved ownership|T01 phone, email, fresh, existing pair, ambiguous schema rejection|
|F02|Postgres transaction and replay storage|T01 restart, disabled endpoint without storage|
|F03|Scoped administration and disclosure|T01, T07 grants, host isolation and public fields|
|F04|Host setup and pause controls|T02 synthetic host only|
|M01|Invite preview and return|T02 mobile navigation, reload and history|
|M02|SMS sign-in plus independent host proof|T02 synthetic verification and claim race, live SMS pending|
|M03|Household and affiliation links|T02, T03 multi-host browser and deduplication|
|M04|Preferences and reviewed recovery|T07 old session invalidation and suppression, live support process pending|
|A01|Cohort assignment|T09 fixed synthetic groups|
|A02|Event capture|T09 replay and distinct counts|
|S02|Member area|T02, T06 mobile browser, physical accessibility review pending|
|P01|Private quote comparison|T08 separate from introductions|
|B01|Interest and updates|T03 superseding requests|
|B02|Pool aggregation|T03 overlapping hosts and compatibility|
|B03|Supplier quote evidence|T03 simulated evidence only|
|B04|Price release and closure|T03 cheaper alternative and pause|
|O01|Transactionally assigned slots|T04 concurrent attempts and conflicting replay|
|O02|Booking changes and confirmation intents|T04 outbox only, transport and inbox acceptance outstanding|
|O03|Service and payment evidence|T05 synthetic receipts and independent completion|
|O04|Cases and reversals|T05 cancellation, partial and full refunds|
|S01|Incremental savings journal|T05 eligible baseline, equal, unknown and incompatible cases|
|S03|Web, print and issuer boundary|T06 simulated issuance and replacement, physical Apple and Google acceptance outstanding|
|S04|Receipt reconciliation|T05 separate commercial entries, no bank integration|
|A03|Trial results|T07, T09 scoped JSON report, no external synchronisation|
|A04|Realised contribution|T09 mature cohort and cost calculations|
|P02|Named introduction|T08 opt-in and withdrawal|
|P03|Instruction to managed sale|T08 isolated sale, no external relay|
|P04|Versioned fee record|T08 synthetic split fixtures, no approved new terms or payouts|
|G01|Provider catalogue|Synthetic redemption cap and reversal, providers unconnected|
|G02|Purchase planning|Synthetic plan and stop, no dispatch|
|G03|Travel controls|Synthetic remedy and inventory, no live inventory|
|G04|Home record references and conditional credit|Private access, disabled path, synthetic settlement review, consumption and reversal. Real funding and policy pending|

## Isolated verification

Use a clean development shell with no provider credentials or production variables. Install the locked dependencies with `npm ci`, run `npm run build`, `npx tsc --noEmit` and `npm run lint`. Supply a disposable PostgreSQL database on IPv4 loopback. **The identity fixture drops tables and the buying schema.** Never point it at shared storage, port forwarding or a live database. Set CHROME_BIN to a local Chromium executable and CHROME_ARGS to a JSON array if required.

```sh
export DATABASE_URL='postgres://tester@127.0.0.1:56387/settled_test?sslmode=disable'
export AUTH_SECRET="$(node -p 'crypto.randomUUID()')"
export BUYING_PASS=true BUYING_APPLE_ORIGIN=https://issuer.invalid BUYING_GOOGLE_ORIGIN=https://issuer.invalid
export BUYING_BROWSER=true BUYING_ENROL=true BUYING_COMPARE=true BUYING_ORDER=true
node --import tsx scripts/test-buying-identity.ts
node --import tsx scripts/test-buying.ts
```

The browser fixture starts its own loopback Next process with an SMS stub. The tests use synthetic accounts, prices and references. Run both scripts in order. For the backwards compatibility check, restart the disposable cluster, load the pre-release application's phone and campaign readers and compare the existing seller ID, assigned sale and photographer choice with the pre-migration fixture. Confirm journal counts and balances remain unchanged.

## Activation and recovery

1. Keep deployment separate from activation. Check the destination database independently of the hostname of any preview. Before a pilot, validate backups and restore, resolve ambiguous account schemas, apply `db/buying/001.sql` through `005.sql` in order under change control, then verify app permissions and issue scoped, expiring grants. Review operator-only API actions and retention with the responsible team.
2. Only enable `BUYING_IDENTITY` after persistent storage, session signing, non-demo authentication and SMS are verified. Every switch requires the exact string `true`. Other BUYING_ suffixes are ENROL, ORDER, COMPARE, PASS, OUTBOUND, INTRO, MANAGED, TERMS, PLAN, CATALOGUE, TRAVEL, RECORDS and CREDIT. Enable dependent capabilities in checkpoint order and only after external acceptance. Keep member delivery separate from property relay. Do not enable customer forwarding or start a dispatch worker on the strength of a local test.
3. To halt intake, pause the host or pool and turn off ENROL and ORDER. Disable optional capabilities and delivery. Preserve authenticated service, existing bookings, support and reversals. Before any pilot data exists the previous application can be restored directly. Application rollback leaves PostgreSQL intact. Once bookings exist retain the servicing build or a compatible forward fix. For data recovery freeze writes, restore into isolation, reconcile identities, bookings, journal entries, receipt references and pending deliveries against the cutoff, then switch only after independent reconciliation. Do not drop the schema or replay external effects automatically.
