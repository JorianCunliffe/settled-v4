# Settled mail gateway

This component runs **separately from Next.js**. Deploying the dashboard to Vercel does not create AWS resources or change mail routing. Use an isolated SES identity and a trial subdomain in Sydney first.

The gateway receives a message for one active alias. SES stores the original privately, scans it and posts a receipt notification. The queue worker requires clean spam and virus results, a passing DMARC verdict and a single visible addressee matching the envelope. The authenticated Settled endpoint must still check the exact opposite participant, consent, active appointment and sale. The gateway cannot infer an individual's authority from domain authentication.

The application can also request GuardDuty screening for uploads. Only an explicit clean result returns success. Scan objects use content-specific keys and expire after one day. Case originals expire according to the supplied retention period. Validate the retention and legal hold process before enabling production.

## Validate locally

Run these commands in this directory. Unit tests use invented messages, test doubles and no network.

```sh
npm ci --ignore-scripts
npm test
cfn-lint --regions ap-southeast-2 -t template.yaml
```

## Connect an isolated deployment

1. Choose an unused subdomain such as `trial-mail.settled360.com`. In SES in `ap-southeast-2`, create and verify that exact domain identity. Publish its DKIM records and a DMARC policy. If configuring custom MAIL FROM, place it on a separate child domain and use the SES-provided SPF and return-path MX records. Never replace the corporate MX records. Use verified test recipients while in the SES sandbox.
2. Review the region's active SES rule set and existing catch-all rules. Pass the existing rule set name to the template. If none exists, create one for this purpose and activate it only after reviewing the generated stack. The stack adds one TLS-only rule for the selected subdomain and stops further rules on a match. It never switches the active rule set.
3. Create two separate Secrets Manager plaintext secrets with independent random values of at least 32 characters. Use the default Secrets Manager encryption key or grant the specific function permission to decrypt a customer-managed key. Use the same values in the intended Vercel production environment as listed below. Never put either value in a commit, deployment command or build output.
4. Review costs and permissions for S3, SNS, SQS, GuardDuty Malware Protection for S3, EventBridge, DynamoDB, Secrets Manager, Lambda, API Gateway, CloudWatch and SES. Build and deploy with the AWS SAM CLI. Supply the **ARNs**, the selected subdomain, approved original retention days, active rule set and HTTPS application origin without a trailing slash. Use a short stack name such as `settled-mail-trial`. The Lambda runtime supplies AWS SDK v3.

   ```sh
   sam build
   sam deploy --guided --region ap-southeast-2
   ```
5. Check the GuardDuty plan is active, configure alarm notifications on the generated NeedsReview alarm, restrict queue and bucket access to operators, and set log retention. Confirm the sender is authorised to use the SES configuration set. Add the SMTP receiving MX on the chosen subdomain only, with priority 10 and target `inbound-smtp.ap-southeast-2.amazonaws.com`.
6. Set the Vercel values, including separate application authentication, cron and database configuration. Begin with observation only. Use test participants in the isolated environment, both verified through the dashboard. When testing production infrastructure, keep customer routes disabled until the pilot passes.

| Vercel variable | Source |
| --- | --- |
| CAMPAIGN_MAIL_DOMAIN | MailDomain |
| CAMPAIGN_MAIL_URL | MailUrl output, including /relay |
| CAMPAIGN_MAIL_TOKEN | Raw value of MailTokenArn |
| CAMPAIGN_INBOUND_SECRET | Raw value of InboundSecretArn |

## Acceptance and operations

* Test both directions with Gmail and an agency test account. Inspect the actual Message-ID on each received copy. The gateway uses Nodemailer's regional SES convention. Confirm it matches before allowing reply-based decisions. Verify threading after changing a subject. Test a signed callback replay, competing replies, a second sale for the same agent, the SES bounce simulator and an unavailable scan. Revoke a route and confirm queued work stops.
* Each outbound request requires bearer authentication and a stable Idempotency-Key. An identical accepted request replays its prior result. A changed payload or pending send returns 409. If SES accepts mail and the function times out, an SES Send event can resolve the reservation. Retry only with the same key and payload. If unresolved, reconcile the ledger with delivery notifications before intervening. Never assume a timeout means the mail failed.
* Validate file size and type in both services. The pilot accepts up to eight static PDF, PNG or JPEG files totalling 2 MiB, a 5 MiB raw original, 64 KiB of text and a 150-character subject. The portable copy is plain text. Supported embedded images are relayed as files and flagged in Settled so they cannot count towards a property photo set. Signatures and quoted history may reveal contact information. Email clients can still choose their own thread grouping.
* Automatic replies are suppressed. Unverified, unsupported, ambiguous or repeatedly unacknowledged events go to the restricted review queue after five receives. Review failures promptly. Contact an affected verified sender via a known channel, request a secure upload for unsupported assets and never replay untrusted messages without review. Avoid copying email contents into log records. The review queue retains events for 14 days.
* To pause, suspend routing in Settled and disable the relay integration. Review queued messages and pending reservations before re-enabling. Do not change unrelated MX records or the active rule set. Deleting the stack retains the private bucket and idempotency ledger, which require a separate governed disposal process.

See [SES receipt fields](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-notifications-contents.html), [SES event publishing](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-retrieving-sns-examples.html) and [GuardDuty scan tagging](https://docs.aws.amazon.com/guardduty/latest/ug/monitor-enable-s3-object-tagging-malware-protection.html).
