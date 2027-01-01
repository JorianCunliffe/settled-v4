# Settled property mailbox

## Try a sale without sending anything

Open [/dashboard?view=bridge](https://www.settled360.com/dashboard?view=bridge) in a private window. Choose **Get me in**. Switch to the agent, draft two photographer options, then send them. Switch back to the seller and reply to that exact message with “Let’s go with A.” The next task belongs to the agent. Try the promise, dated booking and media drafts. Use a synthetic PNG under 2 MiB. Review the photo set as seller. The separate marketing task stays open.

The exercise uses private demo roles and addresses ending in .invalid. No outside message or model call is made. Demo images and PDFs have file signature checks only. Never use real sale documents in this exercise.

## How the checks fit together

* **Address and identity.** Each appointment has independent aliases. The signed-in seller and appointed agent request a six-digit code at their recorded inboxes after accepting the notice. Both must verify. Verification is tied to the sale, appointment, account, alias, contact and notice. Five attempts per ten-minute challenge. Suspension cancels pending relays and requires fresh addresses and verification. Staff cannot verify on someone's behalf.
* **Authority.** The managed campaign is the source of truth. The seller portal sends signed-in participants with an enrolled sale to its campaign journey. For an enrolled sale the legacy journey endpoint reads the same record. Stale writes and legacy document uploads are refused with HTTP 409. If several sales are active, choose the specific campaign in the dashboard. Role and scope come from the authenticated session. An admin assigns a concierge by account ID. A partner sees no mail or files. Demo changes remain scoped to the session. Original mail, callback IDs and verification data are excluded from the dashboard payload.
* **Transport.** See [gateway setup](../gateway/README.md). The domain must match the provider exactly. A signed callback is accepted for five minutes. A durable receipt and queued relay are committed together. An authenticated sender, single matching envelope recipient and non-conflicting sale references are mandatory. The gateway retries a temporary failure, suppresses loops and quarantines unprocessable receipts. A sender's signature may include personal contact details. Messages sent outside the aliases cannot be captured.
* **Evidence.** Rules use freshly written text, the sender, the specific parent message and active option revision. The two-option pilot accepts explicit A and B labels. It recognises a dated booking with supplier, day, month, year and time. A promise keeps the task open. Receipt of a new image set needs the seller's explicit review. Embedded images, common signature logos and promises of future delivery cannot serve as a photo set. Send the actual property photos as file attachments and state that they are ready for review. A fee, change of payment details, offer, signature or release of funds always requires separate verification. No supplier is hired by the software.
* **Stage changes.** The agent can explicitly delegate the move from preparation to Ready to List. A new option selection, revision, asset change or hold invalidates the mandate. All preparation tasks and seller approvals remain required. Other stage movements retain existing authorities. Dated commitments generate follow-up alerts. The worker reminds once per overdue commitment or outstanding photography step, after delivery is confirmed.
* **Files.** The live gateway requires malware checks. Uploads are limited to eight static PDFs, JPEGs or PNGs totalling 2 MiB. Use private authenticated downloads. Never put originals in the public listing bucket. Demo files expire after seven days. Expired demo bytes are collected on subsequent demo uploads. Before onboarding real sales, agree storage, deletion and legal hold policies for the app, private originals and backups.
* **Storage.** Existing managed sales migrate lazily into campaign_sale_records in the same database transaction as the index in integration_pilots_v1. Attachments use campaign_bridge_files. The workspace lock serialises writes. Never revert to the old single-row implementation after migration without reconciling the sale index. Back up and test migration on a copy before enabling provider settings. Production delivery requires persistent Postgres.

## Enable a limited pilot

1. Use the approved gateway and a dedicated subdomain. Set the four CAMPAIGN_MAIL and inbound variables described in its guide. Use independent high-entropy secrets of at least 32 characters for each secret including CRON_SECRET and AUTH_SECRET. Keep gateway variables off previews. Provision the actual agent account role, assigned concierge and seller. Use real phone authentication for these accounts with demo mode and demo sign-in off in the pilot environment.
2. Start with CAMPAIGN_BRIDGE_MODE=observe, the default. In this mode qualifying messages create suggestions against a separate copy of the workflow. Compare suggestions and delivery records with human review. CAMPAIGN_AI_URL and CAMPAIGN_AI_TOKEN are optional, require an approved processor, and are used only for supplementary summary and field extraction. The AI response cannot mutate a workflow. The service must accept the JSON instructions and input, returning summary, next and fields. Extracted fields must be literal excerpts. Offline rules work without these variables.
3. Verify both test inboxes. Check actual received headers, delivery status, Reply in both directions, bounce handling, consent withdrawal, shared-agent sale isolation and file scanning. Configure monitoring on the gateway review queue. Do not enable automatic changes before these checks. For an approved sale set CAMPAIGN_BRIDGE_MODE=auto and add its exact ID to comma-separated CAMPAIGN_AUTO_SALES. Newly received messages are evaluated. Old observations are never executed retroactively.
4. Set CAMPAIGN_BRIDGE_MODE=off to pause new bridge actions and AI. To suspend external delivery for an individual sale, use **Stop forwarding**. To stop every delivery, pause gateway dispatch and remove the mail URL from the deployment. Review queued work before restarting. The five-minute worker returns 204 while disabled. Check the history for failed deliveries and re-verify affected participants.

## Reproduce the checks

Use an empty local workspace with no production credentials. Run npm ci in the root and gateway, then install test dependencies locally without changing the lockfile.

    npm install --no-save --package-lock=false tsx @electric-sql/pglite playwright-core smtp-server@3.23.5
    node --import tsx scripts/test-bridge.ts
    node --import tsx scripts/test-bridge-transport.ts
    node --import tsx scripts/test-bridge-roundtrip.ts
    node --import tsx scripts/test-bridge-roundtrip.ts --smtp
    npm --prefix gateway test
    npx tsc --noEmit
    npm run build
    npm run dev -- -p 3199

In another terminal set CHROME_BIN to a local Chromium executable and run node scripts/test-bridge-ui.cjs http://127.0.0.1:3199. The transport test creates disposable PostgreSQL tables in memory and substitutes a local gateway. The round-trip test runs the gateway MIME parser and composer, signed callbacks, and application worker for two sales sharing the same agent. The optional --smtp mode sends both directions over a temporary local SMTP server bound to 127.0.0.1. All addresses end in .invalid. Provider verdicts and Message-ID replacement are simulated. Only a real provider round trip establishes external delivery.
