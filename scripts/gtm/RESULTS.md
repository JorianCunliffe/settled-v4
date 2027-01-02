# GTM acceptance record · 2 January 2027

**64 PASS · 0 FAIL · 21 BLOCKED** across 85 numbered cases and 32 linked requirements. All 24 executable steps passed. Several cases share a step. The blocked cases require pilot evidence, policy decisions or additional product development.

[Case results and log references](RESULTS.csv) · [Reproduction instructions](README.md) · [Pilot gates](PILOT.md)

## Reproduce this run

Use the prerequisites in the run instructions and a fresh clone.

```sh
git checkout --detach 6e831773e160789a2aa26ac068b29a93fecb090b
bash scripts/gtm/run.sh
```

- Application base and production smoke target were on `23bee10098606db0bda3a5ab511660a1b6e3e3e7`. All changes in this branch are under scripts.
- Tested tree `29422c2c857e9d157e223dd0e9186a78e4cb38b6`. The `db/buying` subtree was `8deefa0b2a33efc50d05cba4f25c9c5e3ffe86ce`. Local Next.js 14.0.4 production build, Node 24.24.0, npm 11.21.3, Linux x86-64, packaged Chromium 158 and a fresh PostgreSQL 19.0 cluster. The embedded package has a beta version tag. Recheck on the intended hosting database version before activation.
- Exit code 0. The process stopped the temporary database. Each run creates its own local folder. Paths below are relative to that folder. The published CSV is the generated matrix. Keep raw logs, database files, session data, QR codes and screenshots private.

## Evidence from this run

|Cases|Observed outcome|Evidence|
|---|---|---|
|04–07, 18–20|On the same schema the pre-migration seller reached the same authorised photography sale, a new renter completed the buying journey without a sale, and the overlapping household used two hosts. After database restart the fixture still held 38 bookings and a net journal of 62,500 cents.|logs/identity.log, logs/buying.log, logs/restart.log|
|09–17|An operator generated a decodable invitation. The member preview retained five placement labels without conferring trial rights. The keyboard, small screen, private comparison and print checks passed.|logs/operator.png, logs/card.png, logs/comparison.png, logs/receipt.png, logs/receipt.pdf|
|21–31, 36–40|The final slot had one winner. Changed prices required consent. Revocation preserved support. An old session failed after reviewed replacement. A synthetic receipt reversed independently of buyer value. Pass issuance used two simulated providers.|logs/buying.log|
|32–35|With a $1,200 public price, a $1,050 eligible alternative and a $1,000 order the verified gain was $50. Full refund returned it to zero. Equal price, unknown evidence and different scope produced zero.|logs/buying.log, T05 markers|
|38–47, 64|Provider failure, travel charges, restricted records, reversible credit, cohort maturity and independent comparison costs passed. Matched card and email fixtures each had four assigned and two first uses. Unmatched email stayed separate. These are synthetic observations.|logs/buying.log, logs/tracker.log, logs/worksheet.json|
|48–54|Seven campaigns, seller feedback, direct offer and settlement, simulated integrations and private photographer delivery passed. The sale returned to market, settled and retained its tasks. The second session remained unchanged.|logs/ui-*.log, logs/campaign-engine.log, app/outputs|
|55–63|The gateway, local SMTP round trips, provider doubles, duplicates and cross-sale denials passed without external delivery.|logs/bridge*.log, logs/gateway.log, logs/resend-*.log, logs/sandbox.log|

## Fixes and retest

The initial clean installation skipped the embedded PostgreSQL library links with npm lifecycle scripts disabled. The runner now explicitly hydrates the locked platform package. A subsequent isolated lint run searched outside the archived project. The runner sets the root boundary on the scratch ESLint config, retaining the original project rules. A complete fresh checkout retest passed after both fixes.

Compilation still warned about stale browser data, unavailable external font CSS during offline tests and Edge compression APIs in jose. Lint reported existing custom font placement and two hook dependency warnings in ScrollToTop and useShortedProperty. Review those separately and check the actual Edge runtime before changing session code. No application modification was necessary for this run.

## Separate production smoke

Nine anonymous GETs on www.settled360.com passed. Home, sign-in, member home and a disabled invitation shell returned 200. Sell and the photography dashboard redirected to sign-in with the original path. The member, disabled preview and public buying APIs returned 503 with `membership_unavailable` and private no-store responses. No credentials, customer actions, outbound communication, financial transactions or production writes were used. Page shells alone give no proof of live enrolment.

## What remains

Cases 65–85 stay blocked. Prioritise a verified host handoff, recovery, real-device accessibility and fulfilment rehearsal before admitting customers. Resolve the uninvited enrolment route and tracker window differences before claiming those capabilities. Keep unsupported agency conversions, land and development routes, unapproved terms and live provider operations off. Use the pilot checklist for evidence owners and stop rules. Re-run the command after each code or schema change and retain the new commit with its results.
