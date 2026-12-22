# Settled integration partners

**Implementation update.** A local [test pilot](PILOT.md) now accompanies this original selection brief. The pilot defaults to simulated responses. No production agreement or provider credentials are bundled.

**Decision brief for the 22 December 2026 strategy meeting**

Scope covers Australia, with Queensland examples. Prices in AUD are public reference points. Production terms, connected agency rights, licence scope and volumes require confirmation. No accounts, orders, provider tests or agreements were created.

**Make Archistar CMA reports available from the main navigation to every signed-in user.** Give each person their own report history, including searches before they buy or sell. Membership, subscription, organisation, sale stage and role play no part in CMA access. Each report stays private to its requester. A seller can start a sale later without exposing their other searches.

[API and provider mappings](CONTRACTS.md) · [OpenAPI 3.1 with examples](openapi.json) · [Offline contract checks](validate_contract.py)

## Recommended shortlist

| Service | First choice | Why it fits Settled | Decision before spending |
|---|---|---|---|
| Automated comparable market analysis (CMA) | [Archistar](https://www.archistar.ai/for-realestate/) exclusively | Branded CMA is a published product. [Property Data API](https://docs.archistar.ai/) provides address matching. | Obtain the CMA-specific interface and rights for all authenticated Settled accounts. A public CMA generation endpoint could not be verified. |
| Property and planning reports | [Archistar](https://docs.archistar.ai/) first, [Landchecker](https://landchecker.com.au/landchecker-in-your-state/property-details-api/) for specific gaps | Reuse the selected property for planning and development information. Landchecker advertises report PDFs and has a [Queensland example](https://landchecker.com.au/products/property-reports) covering planning and hazards. | Compare coverage and issue dates for the same Queensland lots. Only purchase additional layers that fill a documented gap. Neither a missing overlay nor an unknown result proves absence of risk. |
| PDF signing | [Docusign](https://developers.docusign.com/docs/esign-rest-api/quickstart/) for the pilot, [Annature](https://docs.annature.com.au/api-reference/introduction) as the Australian alternative | Docusign matches the meeting's brand preference and has a free development environment. Annature has a specific [partner programme](https://docs.annature.com.au/api-reference/partner-program) for managing multiple organisations. | Compare agency-branded sending, permissions, initial fields, audit certificates, support and commercial terms. Start with one production provider. |
| Australian AML checks | [bronID](https://www.bronid.com/integration-options/api) for API testing, [Securexchange / InfoTrack](https://www.securexchange.com.au/aml-ctf-compliance-centre/) as the sector alternative | bronID supports hosted individual and organisation checks, beneficial owners, screening and status callbacks. Securexchange supports real estate onboarding and existing verification workflows. | Ask [InfoTrack integrations](https://www.infotrack.com.au/api/) for specific AML creation, status, evidence and reliance APIs. General API availability alone leaves these unconfirmed. |
| Settlement tracking | [PEXA Exchange APIs](https://www.pexa.com.au/api-pricing/) under an intermediary agreement | PEXA expressly lists software providers making subscriber workspace status available to third parties including sellers and agents. | Get a participating subscriber, consent, permitted recipient list, milestone catalogue, test access and pricing. Until then, display clearly attributed confirmations from the appointed practitioner. |

## What to ask each partner

### 1. Archistar is the first commercial dependency

Ask [Archistar enterprise](https://www.archistar.ai/data/) for a written product schedule and one worked Queensland CMA. Request all of the following.

- **Delivery.** Supply the CMA interface or authorised embedded flow, authentication, sandbox, example request, response, error states, job status, PDF or hosted viewer, link expiry and branding. Confirm whether the report includes comparable rows and an indicative range or is available as a finished document only.
- **Audience.** Permit any authenticated Settled account, including free accounts and people looking to buy, to request reports on multiple properties. Confirm Queensland sales-data restrictions, permitted retention, repeat viewing, printing, export, attribution and any downstream data licences. No public or cross-account sharing is assumed.
- **Report contents.** Ask for sale recency, radius, property type, area and building-age filters, plus low and high sales and an insufficient-data response. Ask whether the meeting's example of five sales at each end over six months is available. Preserve Archistar's methodology and caveats.
- **Economics.** Quote 100, 1,000 and 10,000 reports a month, including lookup charges, failed queries, duplicates, reopens, overages, concurrency and fair-use terms. These are comparison volumes. Set a supplier spend alert without introducing a paid-user gate.

The public [API terms, clauses 1.2, 1.3 and 2.6](https://www.archistar.ai/apiterms/) constrain use of the zoning database and flat files, including AI and automated valuation uses. Keep those inputs out of AI and valuation pipelines unless expressly licensed. The CMA-specific agreement must independently cover delivery to Settled users. The existence of [one-click branded CMAs](https://www.archistar.ai/for-realestate/) in the product does not establish the terms of an API licence.

### 2. Signing and AML have different cost drivers

| Candidate | Published price | How to use it in negotiations |
|---|---|---|
| [Docusign API Starter](https://ecom.docusign.com/en-AU/plans-and-pricing/developer) | $75/month equivalent, $900 billed annually, starting at 40 envelopes/month. Additional tax may apply. | At 40 envelopes the base cost is about $1.88 each. Ask whether Settled's agency model requires partner terms. [Per-envelope Connect](https://developers.docusign.com/platform/webhooks/connect/create-webhook-listener/) is the proposed notification method. |
| [Annature](https://www.annature.com.au/pricing) | $1.75 per envelope at the public rate, or $70 for 40 before extras. | Ask for the API partner rate, GST basis, sender branding, temporary links and test mode. The public rate is a benchmark only. |
| [bronID Business](https://www.bronid.com/pricing) | $300/month and $1,000 integration, plus checks, ex GST. | Ask whether this plan covers checks performed solely for Settled's own reporting entity. |
| [bronID Distributor](https://www.bronid.com/pricing) | $990/month and $5,000 integration, plus checks, ex GST. | Budget against this plan if agencies need their own subaccounts. Ask for the start-up discount before signing. |
| [bronID transactions](https://www.bronid.com/pricing/transaction-fees) | On the two API plans, individual eDocument checks are $2, Tier 1 data checks $4.50, watchlist screening $0.50 and negative media $0.50. Tier 1 organisations cost $18 per level, ex GST. | Price each configured procedure, extra ownership layers and repeat checks. One identity check does not represent total compliance cost. |

[bronID's published start-up criteria](https://www.bronid.com/pricing) include incorporation within three years, fewer than 50 staff and annual revenue below $1 million. If accepted for Distributor, the advertised waiver of the setup fee and 20% monthly discount would reduce fixed first-year cost from **$16,880 to $9,504 ex GST**, before transactions. Confirm eligibility, duration and plan coverage. This is an illustration assuming twelve discounted months.

**A timing correction to the meeting matters for the product.** Under [AUSTRAC's guidance for real estate brokers](https://www.austrac.gov.au/industry-and-business/obligations-and-guidance/your-amlctf-program/customer-due-diligence/initial-customer-due-diligence/delayed-initial-customer-due-diligence), a seller's agent completes initial customer due diligence on the seller before providing the designated service. Where delayed checks on the other party are permitted, complete them as soon as reasonably practicable, bounded by the earlier of 28 days after exchange and three days before the originally agreed settlement day. The clock is tied to exchange, not the unconditional date. Eligibility for delay and applicable policy must be recorded. Confirm the designated services and responsibilities of Settled, each agency and any practitioner with their compliance leads. [AUSTRAC's outsourcing guidance](https://www.austrac.gov.au/industry-and-business/obligations-and-guidance/additional-guidance/using-outsourcing-help-meet-your-obligations) informs the separate review and oversight controls.

### 3. PEXA needs a specific request

Approach the [PEXA API team](https://www.pexa.com.au/pexa-apis/) as an **Intermediary Service Provider** seeking read-only status for consented subscriber workspaces, with updates for authorised sellers and agents. Ask for permitted data fields, subscriber onboarding, matching references, status definitions, delivery method, revocation, data retention and per-workspace costs. Request confirmation of scheduled, rescheduled, delayed, ready, completed and cancelled events individually. Treat attendance in the workspace as unconfirmed.

[PEXA's access terms](https://www.pexa.com.au/api-pricing/) make the integration agreement a prerequisite for portal access, credentials and testing. API fees are separate from transaction fees. [PEXA Tracker](https://www.pexa.com.au/products/pexa-tracker/) is a read-only product. Its availability does not establish a feed for Settled. The pilot can record verified practitioner updates without connecting to a workspace. No signing, lodgement, disbursement or bank instructions enter this integration.

## Order of work

1. Request the Archistar CMA schedule and PEXA agreement in parallel. These have the most uncertainty around who may receive data.
2. Prove the personal report flow using synthetic fixtures. Demonstrate both a free signed-in account and a partner account, plus a denied cross-account request.
3. Test one appointment, one revised marketing approval and one declined agreement in a signing sandbox. Compare the signed PDF and evidence to the authorised revision.
4. Run individual and trust cases with a test AML provider, including requests for more information and review. Confirm the reporting entity and costs before using live data.
5. Follow a rescheduled sale through practitioner confirmation, then verify which steps PEXA can replace. Reconcile a missed notification and revoke access during the demonstration.

The pilot sequence and provider preferences other than Archistar CMA are recommendations. Nothing here authorises a paid subscription or represents a completed connection.
