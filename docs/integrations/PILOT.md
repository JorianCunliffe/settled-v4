# Settled integration pilot

Use **Property reports** from the home page or **Sale services** from the sale plan. Everything defaults to simulation. The original [design](CONTRACTS.md) and [OpenAPI document](openapi.json) include future capabilities. This pilot is for synthetic test records only.

## Try the pilot

1. Start Settled with `npm run dev` in a disposable workspace with no database, Twilio, Blob or provider credentials. Sign in at `/signin` using **Get me in**. Each demo sign-in gets a private workspace. Keep that session open to revisit its history.
2. At `/reports` find the example address and select **Generate CMA**. Compare the ten fictional sales, view the sample PDF and try the three other report types. Reopen results under **My reports**. A normal user account keeps its own history across sessions, regardless of subscription, role, partner status or sale.
3. At `/services` preview a document and request its signature. Approve the photography quote, retrieve both PDFs and revise the quote. Approval is specific to the signed revision. The updated quote requires a new signature.
4. Try an individual check or a trust with a beneficial owner. Complete the hosted form simulation, request more information or record a test review. A trust cannot pass review while the owner check remains open.
5. Connect the simulated PEXA workspace, delay settlement and revoke access. Switch to practitioner updates to enter a sample date. Return to `/sell` for a summary. No simulation changes the shared journey stage, authorises a payment, confirms funds or completes a legal agreement.

## Provider coverage

| Integration | Implemented behaviour | Access still needed |
|---|---|---|
| Archistar | CMA, property hazards and arbitrary addresses use fixtures. The documented Bowen Hills example can use the test key for address resolution, planning and development. The API sends only the fixed example to Archistar. | Confirm a test-only key, fields and licence. Obtain the separate CMA delivery contract for all signed-in accounts. No alternative CMA source. |
| Docusign | Single test signer, four document purposes, send, void, status, signed document and certificate. The demo adapter uses the developer API host and one configured test recipient. | Developer OAuth token, account and approved test inbox. Token rotation is manual. No production OAuth or agency delegation. |
| bronID | Hosted individual test form and refreshed status in the development environment. A provider result goes to review. Trust and compliance decisions use local simulations. | Test credentials and portal access. Real review, entity policies, statutory deadlines, screening decisions and production evidence storage are outside this pilot. |
| PEXA | Local workspace and practitioner simulations only. Scheduling, changes, completion, event history and revocation are separate from receipt of funds. | Integration agreement, actual subscriber authority, workspace matching and approved event catalogue. |

The alternatives Annature, Securexchange and Landchecker are unconnected. The Annature hook and external hosted report delivery in the target contract are disabled. Report PDFs use a private route. Test-only resources under the journey include `GET /test-kit`, `GET /test-kit/{purpose}` for previews and `POST /simulate/{action}` for signing, declining, quote revisions, identity submission, owner verification and settlement simulations. The service uses the existing sample journey ID only. The server checks document bytes, recipients and approved fixture references against the test kit. The user can play different parties within their own simulated sale. This does not establish production participant permissions.

## Configuration and safeguards

- Leave the optional variables in [the environment template](../../.env.example) empty to use fixtures. Only use test credentials in an untracked local environment. No new subscription is required to run the demo.
- To enable a specific adapter, set a strong AUTH_SECRET and SETTLED_TEST_ACCOUNT to one existing non-demo test user's internal ID, plus that provider's test settings. Sandbox dispatch is disabled for Vercel production, demo logins and other accounts. Docusign can send email to the configured recipient when deliberately connected. Use a controlled test inbox only. Do not configure a production Archistar key. Its test examples use the same documented host as its main API.
- For authorised tests, register a Docusign JSON SIM or bronID callback on the corresponding test account, using `/api/integrations/v1/hooks/{docusign|bronid}/{connectionId}`. Set SETTLED_TEST_CONNECTION to the matching opaque identifier and the relevant signing key. Signed events schedule authoritative refreshes. Reloading the services list processes pending work, with fallback status polling limited to once every 20 minutes per envelope and once a minute per check. A write with unknown outcome remains flagged for reconciliation. This pilot has no always-running background worker.
- Each workspace has isolated records, receipt keys, a test queue and private PDF bytes. It follows the existing Postgres configuration and uses a single row in `integration_pilots_v1` per account or demo session. With no database, state is process-local and lost on restart. Keep this pattern for limited test volumes only. Do not store real customer identity records or contracts. Multi-party role grants, encrypted document storage, retention jobs and separate scalable tables remain production work.

## Verification

Signed demo logins keep their sale stages, tasks, sample documents and listing preview in their own pilot workspace. Documents are limited to small examples and the private preview at `/listing/-1` is never added to public search. Resetting the sample sale affects only that session's sale and listing preview. The independent reports and service simulations remain available for the session.

Both browser scripts accept `https://www.settled360.com --isolated-live` for a live acceptance run. They require an isolated demo session before any journey writes. The service checks also verify that the provider adapters are disabled. The sale test verifies database persistence, data separation with a second login and private listing access.

- Run `npm run build` and `npx tsc --noEmit`.
- Run `npx --yes tsx@4 scripts/test-sandbox.ts` for local adapter tests. The script intercepts provider HTTP, checks all four roles and three entitlements, verifies callback handling and simulates uncertain delivery.
- Run `node scripts/test-integrations.cjs http://localhost:3468` against a disposable local instance with demo sign-in enabled, Chrome and playwright-core. The existing `scripts/test-sale.cjs` regression needs DEMO_MODE=false, DEMO_SIGN_IN=true, AUTH_SECRET configured and no database or storage credentials. It resets the sample journey.
- Run `python docs/integrations/validate_contract.py` for the separate design checks. Regenerate TypeScript definitions after schema changes with `npx openapi-typescript@7.13.0 docs/integrations/openapi.json -o src/lib/integrations/schema.d.ts`.
