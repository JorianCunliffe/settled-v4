# Settled API contracts and provider mappings

**Implementation update.** See the [pilot coverage and limitations](PILOT.md) for what runs today. This document describes the target contract, including production controls outside the synthetic pilot.

[Partner selection and costs](README.md) · [OpenAPI 3.1](openapi.json) · [Schema checks](validate_contract.py)

**Design only.** Proposed Next.js routes under `/api/integrations/v1` sit beside the [existing API](../API.md). All paths below without a provider hostname are Settled routes unless a provider is explicitly named. Examples are synthetic. The public contract separates what a Settled user can request from the provider calls an authorised worker may make. Never accept a user-supplied provider credential, callback URL or account override.

## 1. Personal property research

Add **Property reports** to the signed-in navigation and link to it from both buying and selling. The user can find a property, select the match, request an Archistar CMA and reopen it in **My reports** without creating a journey. Keep an optional subsequent action to start a sale separate from the report request. Do not automatically link report history to an appointed agent.

| Settled route | Contract |
|---|---|
| `POST /properties/resolve` | Address → 200 Matches. The returned propertyId is a user-bound Settled reference. |
| `POST /reports/cma` | CmaOrder → 202 CmaPending. The only request field is propertyId. |
| `POST /reports/property` | PropertyOrder → 202 PropertyPending. Separate product policy for planning, development or hazards. |
| `GET /reports` | 200 ReportHistory. Owner only. Optional opaque cursor. |
| `GET /reports/{reportId}` | 200 Report. Poll pending jobs. A structured result is displayed here. |
| `GET /reports/{reportId}/pdf` | 200 private PDF stream for ready, licensed PDF delivery. |
| `POST /reports/{reportId}/launch` | 200 Launch. Short-lived, user-bound access to a licensed hosted viewer. |

**End-to-end example.** Each POST uses a fresh UUID in `Idempotency-Key` and the user's normal authentication. The address is an [Archistar sandbox example](https://docs.archistar.ai/). IDs, timestamps and results below are illustrative.

```http
POST /api/integrations/v1/properties/resolve
Content-Type: application/json
Idempotency-Key: 10d0702b-fde5-4509-a155-8769f094ba30

{"streetAddress":"38 Cintra Road","suburb":"Bowen Hills","state":"QLD","postcode":"4006"}
```

```json
{"matches":[{"propertyId":"prop_42","matchedAddress":"38 Cintra Road, Bowen Hills QLD 4006","expiresAt":"2026-12-22T05:10:00Z"}]}
```

```http
POST /api/integrations/v1/reports/cma
Content-Type: application/json
Idempotency-Key: 240f9005-4862-4856-901d-51527ab42a8c

{"propertyId":"prop_42"}
```

```json
{"id":"report_42","version":1,"updatedAt":"2026-12-22T05:00:00Z","product":"cma","provider":"archistar","status":"queued","addressLabel":"38 Cintra Road, Bowen Hills QLD 4006","requestedAt":"2026-12-22T05:00:00Z"}
```

`GET /api/integrations/v1/reports/report_42` can then return the following shape.

```json
{"id":"report_42","version":2,"updatedAt":"2026-12-22T05:10:00Z","product":"cma","provider":"archistar","status":"ready","addressLabel":"38 Cintra Road, Bowen Hills QLD 4006","requestedAt":"2026-12-22T05:00:00Z","issuedAt":"2026-12-22T05:10:00Z","delivery":"pdf","attribution":"Archistar (synthetic demonstration)","disclaimer":"Indicative only. No real property assessment."}
```

**Access rules apply to every step**, including matching, retrieval, refresh, file access and viewer launch. No membership, ownership of the researched property, sale, subscription, organisation, `payment_required` test or role restriction. Anonymous requests receive 401. Unrelated authenticated users receive 404 even when they belong to the same organisation. Require a valid session for every private stream. A demo role switch never confers access to another account. Recheck expiry and rights on every view. Keep expired entries to permitted metadata only, or remove the row if retention is prohibited. Any anti-abuse limits must apply fairly across account types.

### Archistar adapter

The [Property Data API](https://docs.archistar.ai/) uses `x-api-key` on the server. Its base is `https://api.archistar.ai/v1`. Confirm the exact environment and entitlements before testing.

| Worker operation | Provider mapping | Result |
|---|---|---|
| Resolve | `POST /property/suggest` with streetAddress, suburb, state and numeric postCode. Preserve the four-character postcode locally. | Map result.propertyID, regionID and matchedAddress to an expiring match. Confirm unit, lot and locality before ordering. Return no matches when uncertain. |
| Planning | `POST /property/planning-essentials` with propertyID | Return licensed planning facts, zoning and overlays with sources and dates. Preserve unknown values. |
| Development | `POST /property/development-potential` with propertyID | Show the provider's assessment as indicative. Validate council coverage. |
| CMA | **Partner method pending.** `requestArchistarCma` below is a Settled worker interface. | Require an authorised Archistar PDF, private viewer or structured response. Keep the original source, date and disclaimer. |
| Additional hazards | [Landchecker](https://landchecker.com.au/landchecker-in-your-state/property-details-api/) if contracted | Resolve its own lot reference and verify against the requested parcel. Obtain the licensed endpoint, fields and authentication. Never send an Archistar ID as a Landchecker property key. |

The proposed internal call is `requestArchistarCma({ requestId, connectionId, propertyID, regionID?, productScheduleId })`. It may return one of the following outcomes. The adapter selects only an approved delivery mode.

| Outcome | Required data | Settled behaviour |
|---|---|---|
| pending | externalJobId, nextCheckAt | Store job key privately. Refresh by approved status method. |
| ready | delivery, issuedAt, attribution, disclaimer and a private artifact reference, protected viewer reference or licensed structured data | Validate property match and licence. Expose only the owner-safe CmaReady projection. |
| unavailable | reason, retryable | Return an explicit insufficient-data or unsupported-property result where appropriate. Do not estimate missing figures or use another provider. |
| unconfigured | missing capability | Return 503 provider_unavailable before accepting a paid job. Use fixtures only in isolated demos. |

No invented Archistar CMA URL, callback or sales-feed entitlement is assumed. A manual Archistar PDF import would require the same distribution rights and a verified order match. Do not use a personal login to automate extraction. Keep licensed zoning data away from AI and valuation tools unless covered by the [applicable agreement](https://www.archistar.ai/apiterms/).

## 2. Transaction services

The prefix **J** below means `/api/integrations/v1/journeys/{journeyId}`. `GET J/services` returns the permitted signatures, checks and trackers for that journey. It never exposes users' personal report history. Reauthorise against both journey and child record on each call.

| Service | Commands | Status and evidence |
|---|---|---|
| Signing | `POST J/signatures` and `POST J/signatures/{signatureId}/void` | `GET J/signatures/{signatureId}` and `GET J/signatures/{signatureId}/files/{signed or certificate}` |
| Customer checks | `POST J/aml-checks`, `POST J/aml-checks/{checkId}/launch` and `POST J/aml-checks/{checkId}/reviews` | `GET J/aml-checks/{checkId}` returns limited progress. The review response is restricted to the reporting entity. |
| Settlement | `POST J/settlement-trackers`, `POST J/settlement-trackers/{trackerId}/events` for practitioner confirmations, `POST J/settlement-trackers/{trackerId}/revoke` | `GET J/settlement-trackers/{trackerId}` and `GET J/settlement-trackers/{trackerId}/events` |

### Signing

A marketing approval request demonstrates the binding to a document and the actual agreed spend. Total is in integer AUD cents.

```json
{
  "purpose":"marketing_approval",
  "document":{"documentId":"pdf_1","revision":1,"sha256":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"},
  "templateVersionId":"approval_2",
  "signers":[{"partyId":"seller_1","role":"seller","order":1}],
  "quoteVersionId":"quote_7","totalAudCents":44900
}
```

1. Resolve the sending organisation, permitted sender, recipients and verified email addresses from assigned parties. Verify current PDF bytes, template fields and all required signers. For marketing, recompute the total and confirm the immutable itemised quote is in the PDF. Refuse mismatches. Other purposes are Form 6, conjunction and sale contract.
2. **Docusign.** Use OAuth and the authorised account's base URI. [Create the envelope](https://developers.docusign.com/docs/esign-rest-api/how-to/request-signature-email-remote/) with `POST /restapi/v2.1/accounts/{accountId}/envelopes`, PDF bytes, signers, routing order, template tabs, `status=sent` and [per-envelope Connect](https://developers.docusign.com/platform/webhooks/connect/create-webhook-listener/) JSON events. Store envelopeId. On completion [retrieve the signed documents and certificate](https://developers.docusign.com/docs/esign-rest-api/how-to/download-envelope-documents/). Use the provider's envelope void operation for outstanding replacements.
3. **Annature alternative.** Use [server credentials](https://docs.annature.com.au/api-reference/introduction) for [POST /v1/envelopes](https://docs.annature.com.au/api-reference/envelopes/create-envelope) with account_id, document base, recipients, order and fields. Use partner privileges only if approved. On [envelope_completed](https://docs.annature.com.au/api-reference/events/envelope-completed), retrieve the authenticated envelope and archive the master and certificate promptly. Its temporary links last 72 hours and can be refreshed by retrieving the envelope.
4. Update from queued to sent, part_signed and collecting_evidence. Only mark completed once signed PDF and certificate are privately archived and bound to this exact revision. A single recipient event or browser redirect cannot complete an agreement. Decline, void, expiry or changed terms block dependent tasks. Retain historic evidence. Reconcile any send or cancellation with an uncertain outcome before trying again.

**Journey effect.** A signed appointment triggers the next task only once all required agreements and applicable checks are satisfied. Recheck current quote version, total and full signature evidence inside the booking transaction. A price change invalidates the old approval even if an older completion webhook arrives later.

### Australian AML

```json
{"partyId":"seller_1","side":"seller","entityKind":"individual","reportingEntityId":"agency_1","policyVersionId":"policy_3","authorityRecordId":"auth_5"}
```

- Resolve the obliged entity, authority record, active policy, represented side, subject and beneficiary requirements. One case per entity, obligation and party. Require separate authority for another agency. Do not infer reliance from an existing result. Begin intake before a designated service where required. Apply the [timing and oversight rules](README.md) to the service being provided and store the basis, original settlement date, exchange date and deadline. A reschedule cannot silently extend the original deadline.
- **bronID v5.** Use [server authentication](https://v5.docs.bronid.com/kyb-api/authentication) and [separate environments](https://v5.docs.bronid.com/kyb-api/environments). Call [POST /v5/forms](https://v5.docs.bronid.com/kyb-api/forms) with country AUS, provider entity type and only authorised prefill. Persist trace and protected formUrl. Keep identity documents in the hosted workflow where possible. Use [GET /v5/verifications/{trace}](https://v5.docs.bronid.com/kyb-api/webhooks) for current detail. Bind any stakeholder trace to its parent and reporting entity.
- Treat new or info as action_required where a form is available, pending as processing and a verified identity as an input to review. Route screening hits, unknown statuses, rejected attempts and unresolved owners to restricted review. Show the subject neutral next steps. Do not expose risk flags, suspicion reporting, reasons or identity documents in timelines, emails or general APIs.
- A reporting-entity reviewer records `expectedVersion`, `policyVersionId`, `evidenceId` and one of satisfied, request_information, escalate or do_not_proceed. Record reviewer identity from the session. The ordinary closed status never grants permission on its own. Only an applicable, current satisfied decision can release the gate. Reopen on material changes. Restrict compliance evidence to authorised staff with an audited review channel.
- **Securexchange alternative.** Confirm private API products, permitted reliance, consent record, evidence retrieval and subaccount isolation before mapping it. Until contracted, no automated provider fallback or transfer of personal details.

### PEXA and practitioner tracking

Choose one connection for a contract. The references are opaque Settled records.

```json
{"source":"pexa","subscriberId":"sub_1","workspaceLinkId":"link_1","consentRecordId":"consent_1","contractId":"contract_2"}
```

```json
{"source":"practitioner","practitionerPartyId":"lawyer_1","contractId":"contract_2"}
```

- **PEXA.** Implement `linkWorkspace`, `readStatus` and `stopTracking` only after [PEXA approval](https://www.pexa.com.au/api-pricing/). These are internal names. The subscriber must authorise access. Verify the workspace-to-contract match, audience, expiry and permitted fields. Pull or subscribe only as supported by PEXA's documentation. No assumption of webhook delivery, specific authentication or attendee events.
- **Practitioner.** Verify the appointed professional before granting limited event-writing access. Require an evidence reference, expected version and timestamp. Only practitioners assigned to that manual tracker may submit events. A practitioner event can never be presented as PEXA confirmation.
- **Normalisation.** Map only confirmed source meanings to scheduled, rescheduled, ready, delayed, completed or cancelled. Store event time separately from receipt time. Scheduled and rescheduled events require a timestamp with offset. Unknown mappings go to review. Stale data shows its last confirmation time. Preserve history when correcting or replacing a tracker.
- **Effects.** Update calendar and allowed notifications after reconciliation. Completion prompts confirmation of settlement and funds as separate actions. Never mark funds received or archive the journey from a scheduling event. Revocation stops polling, queued notifications and reads immediately. Recheck at dispatch. No endpoint moves money.

## 3. Operational rules

### Authorisation and storage

- Authenticate each handler. Existing [middleware](../../src/middleware.ts) covers pages only. Resolve the [session](../../src/lib/session.ts) or a verified [legacy login](../../src/lib/auth.ts) to a stable account. Namespace identities to prevent ID collisions. Reject conflicting credentials. No request-provided actor or demo role is authoritative. Verify origin and CSRF protections for cookie writes. Demo sessions use isolated synthetic data and cannot start live work.
- Keep jobs and provider bindings in durable storage. Add account ownership, journey participants, provider connection scopes, party records, versioned documents, approved templates, authority records, policy versions and compliance reviewer grants before use. A partner dashboard receives aggregates only.
- Replace the [public journey upload path](../../src/app/api/seller-journey/documents/route.ts) for sensitive files. Store encrypted private artifacts with hashes, version IDs, access audit and retention classes. Serve through authorised streams or short-lived grants, with no-store responses. Validate provider viewer destinations and do not log bearer URLs, raw screening data or documents. Apply each licence and retention policy to both originals and projections.

### Delivery and retries

1. On every client POST require a UUID `Idempotency-Key`. Bind it to principal, scope, method, path and canonical payload digest. Same key and content returns the same operation. Changed content returns 409. For expiring viewer grants replay only the same unexpired grant or return 410. Do not log the target. Validate `expectedVersion` on changes. Reauthorise even on replay.
2. Atomically persist the operation, request key and outbox row before 202. Use a durable queue worker. Uniqueness must also cover a current envelope per revision, an active check per obligation and a tracker per contract. Collapse concurrent identical report requests per user and property while pending. Never cross-user cache private results.
3. Retry transient reads with capped exponential backoff, jitter and Retry-After. Before retrying a potentially charged write, reconcile by provider reference or supported idempotency mechanism. When confirmation is impossible, place it in human review. Never retry blindly. Apply configurable budgets and usage alerts. Log provider, SKU, request, cost basis, units, result and latency without personal data.
4. Consumers use the internal **AdapterEvent** in the schema. Resolve resource ownership from the stored connection and provider ID. External endpoints accept the provider's own JSON. Persist a restricted event record before acknowledging, deduplicate by connection and source event, and reconcile authoritative state. Older events cannot undo confirmed results. Reject invalid credentials and quarantine unknown bindings. A duplicate returns 200 without repeating notifications.
5. Project accepted changes to a task history and a notification outbox using an operation/version key. Recover missed events with periodic status checks where authorised. On a provider outage show the last confirmed state and age. Return a problem body with a request ID and retry guidance. A missing integration never returns invented success.

| Incoming path under API base | Verification and duplicate handling |
|---|---|
| `POST /hooks/docusign/{connectionId}` | [Connect HMAC](https://developers.docusign.com/platform/webhooks/connect/validate/) over raw bytes and configured indexed headers. Match account and envelope in the [JSON SIM payload](https://developers.docusign.com/platform/webhooks/connect/json-sim-event-model/). Use a stable event identity or a digest of the authenticated delivery plus semantic deduplication by resource version. |
| `POST /hooks/annature/{connectionId}` | [Annature](https://docs.annature.com.au/api-reference/webhooks) sends a static X-Annature-Signature secret. Compare in constant time, deduplicate webhook_id and re-fetch before trusting status or file locations. |
| `POST /hooks/bronid/{connectionId}` | [bronID v5](https://v5.docs.bronid.com/kyb-api/webhooks) uses signature version 2 and HMAC-SHA256 over the body. Verify the hex signature, tenant and trace. Deduplicate deliveryId, including legitimate repeats with the original timestamp. |

The provider examples sometimes omit delivery IDs. If absent, bind a digest of the verified bytes to the connection and apply a second uniqueness check on the semantic state change. For bronID, ignore older timestamps for the same trace. Never treat a delivery identifier as authentication.

## 4. Acceptance and verification

Run `python docs/integrations/validate_contract.py` with Python 3.10+, `openapi-spec-validator` and `jsonschema[format]`. This validates the specification, embedded examples, negative payloads and declared authentication. It cannot prove running permissions, delivery or vendor access.

| Test to run when implemented | Required outcome |
|---|---|
| Repeat resolve → CMA → read → view for every signed-in role and each entitlement, with no membership and no sale | Identical access. Anonymous session returns 401. Second user cannot list, open or redeem the first user's report. |
| Wrong unit, unsupported address, unavailable CMA licence, expired viewer | No guessed match, substitute valuation, exposed URL or duplicate charge. |
| Duplicate signing completion and changed quote | One archive and notification. Old signatures cannot authorise the new amount. |
| Trust with an outstanding beneficial owner, then verified ID and a screening alert | Restricted review continues. No automatic clearance or risk details in ordinary responses. |
| Exchange 1 March, original settlement 20 March, later postponed | Where the conditional delay rule applies, the original outer limit stays 17 March. Complete sooner where practicable. |
| PEXA consent withdrawn during a notification, late event, practitioner correction | No post-revocation disclosure, no false funds receipt and no relabelling of a manual event. |
| Provider timeout after accepting a chargeable order, followed by redelivery | Reconcile to one order, one billable action and one user notification. |
