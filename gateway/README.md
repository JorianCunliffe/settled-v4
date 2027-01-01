# Settled Resend adapter

[resend.mjs](resend.mjs) is a server-side module bundled with the existing Settled Next.js app on Vercel. It has no separate deployment, project or credentials. Configure it through [Settled mail setup](https://www.settled360.com/mail-setup) and follow the [pilot and consent guide](../docs/EMAIL-BRIDGE.md). An administrator authorises the Settled Resend team through OAuth. The app supplies a short-lived bearer token to the adapter. Never place a provider key in this directory.

## Production routes

| Route on `https://www.settled360.com` | Function |
| --- | --- |
| `/api/campaigns/resend/client.json` | Public OAuth client metadata with the fixed callback address |
| `/api/campaigns/resend/setup` | SMS-verified administrator setup, DNS status and disconnect |
| `/api/campaigns/resend/callback` | Single-use, session-bound authorisation code exchange with PKCE |
| `/api/campaigns/resend/events` | Signed receipt, delivery, delay, bounce, complaint, failure and suppression events |
| `/api/campaigns/worker` | Scheduled retries and eligible reminders every five minutes |

The live relay needs production configuration, the sale’s exact ID in `CAMPAIGN_RELAY_SALES`, a current appointment and both verified inboxes. The app stores the OAuth grant and webhook signing secret encrypted in Settled PostgreSQL. Keep `SETTLED_MAIL_SECRET` stable. Only the mail subdomain `mail.settled360.com` is in scope.

## Message handling

- Settled checks the Svix signature against the raw request and rejects timestamps outside five minutes. For incoming mail it checks the alias and sender before retrieving the body, then checks again before saving. The provider’s DMARC result must pass. A self-reported mail header cannot establish this.
- The adapter accepts a single recipient with consistent identifiers. It rejects conflicting metadata and suppresses relay loops, bulk lists and automatic replies. Inbound text is limited to 64 KiB and subjects to 150 characters. There is no HTML fallback.
- The pilot sends plain text only. Incoming files stay with Resend. Settled never fetches attachment URLs or original MIME content. It appends a withholding notice and skips workflow decisions for that receipt. Verified participants can [upload private JPEG or PNG review images in Settled](../docs/EMAIL-BRIDGE.md#share-photos-privately). The email includes the sender’s text and a sign-in notice. Image bytes remain in Settled.
- Each forwarded copy uses the sender’s Settled alias and the recipient’s verified external address. Settled uses the provider-issued RFC Message-ID and the copy each person actually saw to build reply headers. An unmatched reply cannot drive an automatic decision.
- Settled commits the receipt and queued relay together. Retries reuse the same idempotency key. After eight attempts or 23 hours from the first attempt, the worker stops retrying. Check the provider record before resending an uncertain message. A successful send request records **Relayed**. A delivery event records **Delivered**.

## Validate locally

Run the isolated adapter tests from the app root with Node.js 22 or later. The tests substitute a local fetch implementation and use synthetic email.

```sh
node --test gateway/test/resend.test.mjs
```

See [Reproduce the checks](../docs/EMAIL-BRIDGE.md#reproduce-the-checks) for the full OAuth, setup, webhook, transport, workflow and browser test sequence. No standalone gateway install or cloud resources are needed.
