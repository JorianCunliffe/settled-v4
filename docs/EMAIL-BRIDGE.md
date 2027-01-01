# Settled property mailbox

Settled assigns a seller alias and an agent alias at `mail.settled360.com` to each eligible appointment. The agent emails the seller’s alias from their verified work account. Settled records the exchange against the sale and forwards the plain text to the seller’s usual inbox. **Reply** addresses the agent’s alias. The same process works in reverse. Participants keep their existing mail apps and passwords.

The existing Settled Vercel project runs the dashboard, OAuth callback, signed webhook and scheduled worker. Resend handles delivery and receipt. Settled’s PostgreSQL database stores the authorised connection, sale records, workflow evidence and pending sends. The [Resend adapter](../gateway/README.md) runs inside the app. There is no separate gateway to deploy or Resend API key to issue.

## Start with the private demo

Open the [property mailbox example](https://www.settled360.com/dashboard?view=bridge) in a private window where demo sign-in is enabled. Choose **Get me in**. Demo roles and `.invalid` addresses are isolated to that session. No external email or model call is made.

1. Continue as agent, choose **Draft photographer options** and send the list to the seller.
2. Continue as seller. Choose **Draft reply for A** and send the reply to the agent. The next task is to confirm the booking.
3. Continue as agent. Send the promise draft and check that a due date appears. Send the booking confirmation and check that the next step asks for photos.
4. In the demo, use **Draft photo delivery** and attach a synthetic PNG. As seller, inspect the file and choose **Approve these photos**. Marketing copy still needs separate sign-off.

Demo uploads accept up to eight JPEG, PNG or static PDF files totalling 2 MiB per message and 4 MiB per sale. Format checks provide no malware assurance. Use invented files only. Database-backed demo files expire after seven days and are collected on subsequent demo uploads.

## Connect Resend on Settled

Use the existing Settled project’s **Production** environment. Leave both sale lists empty during connection. Keep live secrets off previews, local demos, client bundles, logs and commits. Apply environment changes by redeploying Settled.

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | Use the existing persistent Settled PostgreSQL connection. The app also recognises `POSTGRES_URL` and `POSTGRES_PRISMA_URL`. |
| `ADMIN_PHONES` | Comma-separated administrator numbers in international format. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` | Existing Settled phone verification for administrators and live accounts. |
| `SETTLED_MAIL_SECRET` | A stable, private Settled secret of at least 32 characters for credential encryption, setup sessions and verification codes. Changing it invalidates access to the stored grant and webhook secret. |
| `AUTH_SECRET`, `CRON_SECRET` | Independent random secrets for signed-in accounts and the worker. Use at least 32 characters each. |
| `CAMPAIGN_MAIL_PROVIDER=resend` | Select direct Resend delivery on Vercel production. Vercel supplies `VERCEL_ENV`. |
| `CAMPAIGN_RELAY_SALES` | Exact, comma-separated sale IDs eligible for forwarding. Empty disables the relay. |
| `CAMPAIGN_BRIDGE_MODE=observe` | Record suggestions without applying workflow changes. |
| `CAMPAIGN_AUTO_SALES` | Exact sale IDs eligible for automatic changes when mode is `auto`. Every ID also needs forwarding enabled. |

1. Open [Settled mail setup](https://www.settled360.com/mail-setup) on the production host. Verify an administrator mobile by SMS. The setup session lasts 30 minutes. A dashboard login or demo session alone grants no setup access.
2. Select **Continue to Resend** and authorise the existing Settled team. Review the requested `full_access` scope. Retrieving received email and registering event notifications require broad access. Webhook metadata may cover the entire team, so use a team dedicated to Settled. Complete consent in the same browser within ten minutes. Settled exchanges the one-time code using PKCE and stores the encrypted grant in its own database.
3. Select **Add mail domain**. Settled links or creates `mail.settled360.com`. Ensure sending and receiving are enabled. Publish the displayed DNS entries with their exact values and priorities for this subdomain and its children only. Leave the root domain’s existing MX records untouched. Use **Check DNS records** and wait for all required records, including the receiving MX, to verify.
4. Select **Connect webhook**. Settled registers its production event endpoint and encrypts the signing secret in PostgreSQL. **Resend is connected** confirms domain and webhook setup. A real inbox round trip is still needed.

Leave optional external AI settings unset for this pilot. The workflow uses local rules. The administrator’s Resend grant is separate from each participant’s consent to forwarding and recording.

## Enable one controlled sale

Use a synthetic managed sale and two distinct, controlled external inboxes first. Sign in with real accounts. The seller and appointed agent must match the current sale. Direct sales, closed sales and sales still matching agents are ineligible. Assign the agent’s actual account and restrict staff access to authorised roles.

1. Add only the test sale ID to `CAMPAIGN_RELAY_SALES`. Set `CAMPAIGN_BRIDGE_MODE=observe` and leave `CAMPAIGN_AUTO_SALES` empty. Redeploy. Check the five-minute worker at `/api/campaigns/worker` is scheduled in the same project.
2. Each participant opens **Property mailbox**, reads the capture and analysis notice and selects **I agree, send me a code**. Each enters the six-digit code delivered to their own recorded inbox and selects **Verify inbox**. Codes expire in ten minutes and allow five attempts. Staff cannot verify for a participant.
3. After both verify, check that both introductory emails arrive. Start a conversation from each inbox using the other person’s Settled address. Reply to the exact message. Check the visible sender, reply address, message IDs, delivery status and sale history in each direction. A message sent directly to the other person’s private address bypasses Settled. Quoted history and signatures can reveal personal details.
4. Check that a second sale with the same agent stays separate. Try a repeated callback, a stale reply and a message from an unverified sender in the local tests. Test withdrawal and re-verification before inviting customers.

## Share photos privately

**Live email is plain text only.** Send to one alias without Cc or Bcc. Resend may hold incoming attachments, including signature images. Settled leaves the files there, forwards the text with a withholding notice and skips workflow decisions for that message. Send any decision again as a clean text reply.

For photo review, both inboxes must be verified. In the sale’s **Property mailbox**, the agent uploads the complete set in a reply to the booking thread and writes “Here are the photos for review.” The email contains the agent’s message and a notice to sign in to Settled. Images stay in the private mailbox.

- Select up to eight static JPEG or PNG images totalling 2 MiB. Each side must be 200 to 10,000 pixels. Allow up to 24 megapixels per image and 48 megapixels across the set.
- Settled makes JPEG review copies up to 1,920 pixels on the longest side, strips embedded metadata and stores the copies privately. Converted files must also fit the 2 MiB limit. Keep the originals separately.
- In the controlled test, confirm the external inbox receives no file or public download link. Check that only authorised accounts can view the copies. Agree retention, deletion and access arrangements for Settled, its backups and Resend before using real sale data.

## Check workflow decisions

During preparation, send the following as the agent.

```text
Here are two photographers. Which do you prefer?
A. Northlight Studio
B. Coast Photography
```

The seller replies directly to the current list with “Let’s go with A.” Settled identifies Northlight Studio and asks the agent to confirm the booking. An agent reply of “I’ll confirm by Friday” creates a follow-up due at the end of Friday in Queensland. A booking confirmation starts with the selected supplier’s name and includes the day, month, year and time. Try “Northlight Studio is booked for 12 January 2027 at 4 pm.” Adjust the example to today’s date or later.

A choice alone never hires a supplier or approves a fee. Conditional choices, revised terms and conflicting replies need review. Payment details, contracts, offers and releases of funds require separate verification.

- In `observe`, compare the source message and suggestions against the human decision. The simulated workflow leaves the live checklist, reminders and stages unchanged.
- For an approved test, set `CAMPAIGN_BRIDGE_MODE=auto` and add the exact test sale ID to `CAMPAIGN_AUTO_SALES`. Redeploy and send a fresh list. Old suggestions are never applied retroactively. Other eligible sales stay in observation.
- In `auto`, the worker can send one reminder for a delivered, outstanding request once due, or after 48 hours for an undated photography step. A changed request invalidates the previous reminder.
- After a confirmed booking, upload photos through Settled. The seller opens **View private photos**, checks the current set, then chooses **Approve these photos** or **Request changes**. A delegated move to **Ready to List** needs the agent’s explicit authority, the seller’s approval and all preparation tasks complete. Recheck authority if the selection or files change.

## Pause or disconnect

- **Stop forwarding** suspends both participants for the sale, cancels queued retries and retains existing records. Restarting requires fresh aliases, consent and verification. A bounce, complaint or failed delivery can also suspend a route.
- Set `CAMPAIGN_BRIDGE_MODE=off` to pause new bridge decisions while allowing forwarding. Clearing `CAMPAIGN_AUTO_SALES` returns enabled sales to observation. Review any outstanding photography requirements before changing modes.
- To pause all forwarding, clear `CAMPAIGN_RELAY_SALES` and redeploy. The disabled worker returns HTTP 204. Review pending sends and provider events before restarting. Removing an ID from the list alone preserves prior verification.
- To remove the provider grant, pause forwarding first, then choose **Disconnect Resend** in mail setup. Settled clears its local connection and attempts to remove the webhook and revoke the grant. If remote cleanup fails, check both in the selected Resend team. The domain and DNS records remain in place.

Back up the database and test restoration before enabling routing. Managed sales move into `campaign_sale_records` with the index in `integration_pilots_v1` in the same transaction. Preserve both on rollback. Review the mail history and reconcile failed or uncertain deliveries with Resend before resending.

## Reproduce the checks

Use a clean local checkout with Node.js 22 or later and no production credentials. From the app root, install test tools locally without changing the package manifest or lockfile.

```sh
npm ci
npm install --no-save --package-lock=false tsx @electric-sql/pglite playwright-core
node --test gateway/test/resend.test.mjs
node --import tsx scripts/test-bridge.ts
node --import tsx scripts/test-resend-oauth.ts
node --import tsx scripts/test-resend-setup.ts
node --import tsx scripts/test-resend-events.ts
node --import tsx scripts/test-resend-transport.ts
npx tsc --noEmit
npm run build
```

The tests use synthetic mail, simulated provider and SMS responses, and disposable PostgreSQL databases where needed. They exercise consent, OAuth rotation, DNS and webhook setup, receipt signatures, routing, attachment withholding, replay protection, retry limits and workflow decisions. Only the controlled inbox test verifies actual delivery.

For the desktop and mobile demo, start `npm run dev -- -p 3199`. In another terminal set `CHROME_BIN` to a local Chromium executable if needed and run the browser test.

```sh
node scripts/test-bridge-ui.cjs http://127.0.0.1:3199
```
