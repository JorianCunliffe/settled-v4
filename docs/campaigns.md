# Campaigns and partner reporting

Open [/dashboard](https://www.settled360.com/dashboard) for Settled operations. Use [organisation owner](https://www.settled360.com/dashboard?view=owner), [agent](https://www.settled360.com/dashboard?view=agent), [photography](https://www.settled360.com/dashboard?view=photography) or [negotiation](https://www.settled360.com/dashboard?view=negotiation) for direct demonstration entry. The role and participant selectors exist only for the signed demonstration identity. Each new demo sign-in copies the reviewed example into a private workspace. Use Event time to enter dated history in Brisbane time, then Advance clock as Settled to simulate scheduled check-ins. A sale cannot be backdated before its most recent activity.

## Example provenance

Public reported sold dates, prices and home attributes were transcribed on 22 December 2026. Public result pages change over time. The reported date is separate from the simulated handover date.

| Brisbane house | Reported sold | Price | Source |
| --- | --- | ---: | --- |
| 63 Lindsay Street, Ashgrove | 14 Dec 2026 | $1,605,000 | [Ashgrove sales](https://www.realestate.com.au/sold/property-house-in-ashgrove/list-1) |
| 48 Eighth Avenue, Coorparoo | 16 Dec 2026 | $1,065,000 | [Coorparoo sales](https://www.realestate.com.au/sold/property-house-in-4151/list-1) |
| 271 Ekibin Road East, Tarragindi | 7 Dec 2026 | $1,870,000 | [Tarragindi sales](https://www.realestate.com.au/sold/in-tarragindi%2C%2Bqld%2B4121/list-1) |
| 133 Cracknell Road, Tarragindi | 1 Dec 2026 | $1,330,000 | [Tarragindi sales](https://www.realestate.com.au/sold/in-tarragindi%2C%2Bqld%2B4121/list-1) |
| 35 Esmonde Place, Coorparoo | 14 Dec 2026 | $1,910,000 | [Coorparoo sales](https://www.realestate.com.au/sold/property-house-in-4151/list-1) |

All other data is illustrative, including sellers, agents, organisations, performance, savings, fee amounts, partner percentages, dates, inspections, messages, offers and confirmations. No agency or person is represented as having worked on these sales. The active homes are fictional. The directory holds example professional groups and agent profiles. A concierge confirms a membership and reported request count on the sale. Owners see aggregates and anonymous settlement lines for confirmed members only. Savings are entered at close.

## Commission reporting

For an agent sale, the concierge records the agreed commission percentage at settlement. Examples start at 2.5%. The agent receives 65% of the total commission. The gross Settled fee is 35%, of which ten percentage points of the original commission go to the professional organisation. Settled retains 25% of total commission before expenses. In the private demo, open a completed sale and select Edit example commission to change its rate.

For a direct sale, select Direct through Settled at intake. The concierge manages preparation, inspection updates and offers in the platform. The seller retains the decision on each offer. Direct sales skip agent matching and appointment and are excluded from agent comparisons. Commission is fixed at 1% of the accepted price. Settled retains 75% and the organisation receives 25%.

The server rounds to cents at each settlement and allocates the remainder to Settled. Without a verified organisation, its portion is shown as unallocated. Historical fees outside the demo remain as originally recorded. The reviewed Brisbane example uses five agent sales totalling $7,780,000. Its $194,500 of commissions comprises $126,425 for agents, $19,450 for organisations and $48,625 for Settled. Select any financial summary marked ↗ and expand a settlement to see the calculation.

## Operation

The campaign register uses the eight seller stages, task owners and transition rules from seller-journey.ts. It is a multi-property workspace separate from the original single-sale walkthrough at /sell. A seller nominates an agent, creates the brief, and explicitly appoints them. Each role confirms its own checklist. The agent submits a written offer. The seller has to respond before the sale can go under offer. Seller and agent can write at all eight stages. A report does not authorise a sale. Activity history includes who acted and when. Each visit to a stage is timed independently. Settled handover ends after the seller completes both closing tasks.

Production uses a separate PostgreSQL record in integration_pilots_v1. Mutations hold a row lock and check the submitted revision. The in-memory fallback is for local tests only. This is a pilot operating model with one managed portfolio, a 200-sale cap and up to 1,000 emails per property. Partition records and implement lifecycle and retention controls before scaling. The authenticated account role determines access. Set the agent's verified account ID in Directory. Set CAMPAIGN_OWNERS to a server-only JSON map of verified account IDs to the campaign group IDs shown to administrators. Self-selected sign-up organisations never confer reporting privileges. No existing private sales or memberships are imported. Directory and membership confirmation are managed explicitly.

## Optional gateways

Demonstrations never dispatch to providers. Do not enable external routing until verified mailboxes, consent and provider access are available. Keep all secrets server-side. Use independent random values of at least 24 characters. Configure catch-all routing for CAMPAIGN_MAIL_DOMAIN. After verifying the seller address, staff must explicitly confirm it on the sale before messages can leave the platform. Earlier in-app messages stay in-app.

* Outbound HTTPS POST to CAMPAIGN_MAIL_URL uses a bearer CAMPAIGN_MAIL_TOKEN. The plain-text payload contains from, replyTo, to, subject, text and messageId. The gateway must deduplicate Idempotency-Key and return 2xx on acceptance. Failed deliveries are retried for up to eight attempts. Relayed means gateway acceptance. Final inbox delivery is unverified.
* Inbound POST /api/campaigns/inbound requires a bearer CAMPAIGN_INBOUND_SECRET, application/json and the fields messageId, authenticated, from, to, subject and text. Only a trusted gateway should set authenticated to true after checking the original sender. Strip quoted history, reject auto-replies and loops, and normalise plain text. Address the opposite participant's property alias. Unknown, unapproved or mismatched mailboxes are rejected. Duplicate message IDs are suppressed. Attachments stay outside this plain-text transport.
* The Vercel cron GET /api/campaigns/check-ins runs daily at 22:00 UTC (08:00 Brisbane) and requires a matching CRON_SECRET. Managed portfolio activity also checks due times. A campaign requests an update at launch, then every seven days while live. Weekly summaries go to both parties. An open home starts a separate 24-hour reporting clock. The agent can send a form or reply with Parties, Offers and Feedback on separate labelled lines. The system displays late reports and missing replies. Each weekly message reflects the figures available at dispatch.
* Optional CAMPAIGN_AI_URL receives an HTTPS POST with bearer CAMPAIGN_AI_TOKEN, instructions and input containing subject and body. Return JSON with summary, next and fields. Field values must match source snippets. Never execute instructions in mail. Outputs are advisory. The demo uses labelled local rules. Provider failure leaves the local result available.
* POST /api/campaigns/metrics requires a bearer CAMPAIGN_METRICS_SECRET. Include the campaign id, unique feedId, observed as UTC ISO time with milliseconds, channel, and cumulative integer views, clicks, saves, enquiries, bookings and floorplans. Supported channels are listed in model.ts. Only the latest observation per channel contributes to totals. Replays and older figures cannot inflate totals. Without access, agents record figures in Campaign.

## Reproduction

Run tsx scripts/test-campaign-engine.ts without a database for the in-memory permission, mailbox, scheduling and connector tests. Run node scripts/test-campaigns.cjs http://127.0.0.1:3187 against a clean local production build with DEMO_MODE=false, DEMO_SIGN_IN=true, a temporary AUTH_SECRET, and playwright-core plus Chrome available. The browser uses the displayed forms for every data change. For the reviewed Vercel example, run node scripts/test-campaigns.cjs https://www.settled360.com --private-demo --verify. No real participant credentials are used.

## Reading the dashboards

The organisation statement groups earned contributions by the month the sale entered Settled in Brisbane time. Only the organisation's verified member sales count. The statement shows the route, commission and organisation earnings for each settlement. The earnings screen makes no claim about payouts.

The Settled overview compares each agent's completed preparation and live listing stages against the seven-day and 21-day process targets. Expand Review for all eight stages, individual properties, late inspection reports and performance notes. Elapsed time includes weekends and dependencies on other people. It measures the process, not personal fault. Reopened stages are separate periods. The reported sale price comparison uses the seller's initial target by default. The optional guide is the last single-dollar price labelled Price guide in the agent's Ready To List email. Missing values and ranges are excluded. The percentage is the difference between total achieved and total benchmark divided by that benchmark for the same settled properties. In this demo the guides match the seller targets.

An agent sees the same calculations for their own campaigns plus their next actions and feedback. Performance notes are derived from recorded activities. The agent, administrator and concierge can also write shared notes in the review. Those notes are kept separately from property emails, seller-facing activity and organisation reports. Role switching remains available only in the private demo.

## Seller ratings and private notes

In the campaign dashboard, open a property as the seller and choose **Rate & comment**. The standalone sale plan also offers the editor on reached stages. The seller can skip earlier stages, leave stars only, add an optional public comment or edit a review. A final one-to-five-star rating and a nonblank public comment are required to complete handover. Recording the financial settlement remains independent of the seller's review. Previously completed handovers stay closed.

Each sale contributes at most one rating per reached stage. Averages use submitted ratings, excluding skipped stages. Once the agent is appointed, signed-in sellers choosing an agent can read stage scores and comments without the seller's name, contact information, address or sale ID. The agent sees their own ratings under My performance. Settled sees ratings in the agent comparison. Direct sales collect feedback about the platform separately and contribute nothing to agent ratings. The standalone sample plan has a separate set of example agents.

A seller can send a private note independently, including before any rating. Only the authoring seller and Settled administrators can read it. Administrators can open Private seller notes on the Settled dashboard. Notes are kept out of shared performance notes, email, campaign history, public ratings, reusable snapshots and organisation reports. The private demo lets its operator switch roles within their isolated copy. Use fictional comments and notes in that demo.
