# Settled journey tests

Run the series from the repository root on an unprivileged Linux x86-64 machine with Git, Bash, GNU coreutils, curl, Node.js 24 and npm. Allow at least 5 GB of scratch space and access to the npm registry during installation. There is no system Chrome or PostgreSQL installation step. Use a clean path without spaces. Port numbers 3187, 3429, 3436 and 56387 on loopback must be free.

```sh
git clone --branch test/gtm-series https://github.com/JorianCunliffe/settled-v4.git
cd settled-v4
bash scripts/gtm/run.sh
```

After integration, use the desired commit on the default branch. The command runs a Git archive of HEAD. Commit test changes first. The runner refuses tracked edits and inherited app configuration. Never provide live credentials, a database URL, actual contacts, a forwarded port or a remote app URL. Do not point the individual destructive identity fixture at a shared database. A staging URL alone gives no assurance about its database.

## Output

[Numbered cases](cases.txt) · [Results of the recorded run](RESULTS.md) · [Pilot acceptance](PILOT.md)

The first output line gives the commit and a private folder under `coverage/settled-gtm.*`. Read `results.csv` or `results.json` there. `status` records process outcomes. `logs/<step>.log` is the evidence for each row. Browser captures include `logs/operator.png`, `card.png`, `comparison.png` and `receipt.png`, plus the print render `receipt.pdf`. Legacy browser captures live in `app/outputs`. The independent worksheet outputs `logs/worksheet.json`.

- PASS requires a successful process and the specified checkpoint text when present. Related assertions share a process. Any failure invalidates its group.
- FAIL means a failed executable check or a missing marker. Inspect the referenced log, correct the cause, commit and rerun in a new directory.
- BLOCKED means an unexecuted dependency or an explicitly identified pilot gate. Unexpected blocked automation exits nonzero. The intentional pilot rows stay blocked in a synthetic run even on a healthy build.
- Installation, isolation, build, type or lint failure can stop before the report exists. Treat that run as failed. Preserve the first error and mark the rest unrun. Never import a partial report as success.

Keep the private run directory local. It contains disposable DB files, temporary credentials, generated QR codes and a synthetic session shared only between the campaign and ratings checks. After checking that both servers and the temporary cluster have stopped, remove only that run directory under coverage. Publish only reviewed, redacted evidence. Each retry creates a fresh directory and a new cluster.

## What executes

1. `run.sh` packages the committed files, installs three lockfiles with lifecycle scripts disabled and clears the test environment. `suite.sh` restores native PostgreSQL library symlinks, checks loopback ports and runs production compilation, application type checking and lint. The test scripts run through tsx. The application tsconfig does not include them.
2. `legacy.sh` drives a separate, signed, local demonstration server with no database or external configuration. The campaign test creates a fixture that the ratings test reopens. Other sessions start fresh. Offline signed gateway and provider checks include local SMTP. Synthetic messages never leave the computer. Network guards limit Node sockets and browser traffic during tests. Registry access is needed only during setup.
3. A password-protected PostgreSQL cluster listens on IPv4 loopback. Before creating the disposable database the runner checks its server data directory against the new run directory. The schema test recreates the legacy variants. Fixed personas, scopes, relative deadlines and intentional trigger events seed the buying journey. No external imports are used. IDs, assignment arms, session material and race winners vary. Assertions check outcomes independently of those values. Disclosure thresholds and date boundaries use separate fixed cohorts.
4. `buying-browser.ts` starts a second local production build process. Only the local verification endpoint is stubbed for SMS. `ui.ts` opens the actual operator page with a synthetic session, decodes the generated QR and exercises member screens. The renter, seller and multi-host journeys use the sign-in UI. Staff evidence is posted through the service layer. A post-restart query checks the booking count and savings journal.
5. `scenarios.ts` extends the database fixtures. `tracker.cjs` independently tests the comparison worksheet calculations. It does not populate an external workbook. `report.cjs` maps results to the 32 requirement IDs. Adjacent legacy scripts remain the authority for property and relay behaviour.

## Coverage by business decision

Numbers below refer to GTM case suffixes. The groups distinguish browser, service, financial calculation and external acceptance. They are not counts of live customers or commitments.

|Decision or exception|Evidence|Remaining gate|
|---|---|---|
|Partner approval, delegated roles, geography, category, existing benefits, marketing and data separation|04–06, 09, 15, 21, 23, 26, 39|65, 83|
|Existing physical card, scanned code, digital ID, portal, email-only placement and abbreviated link|09–14, 26, 47|65–67. The link labels exercise Settled destinations, not a partner site or URL shortener.|
|Unaffiliated visitor, manual verification, renter, owner, additional adult, dual affiliations and expired access|08, 15, 18–23, 26–27|67–68|
|Phone loss, corrections, account exit, optional marketing, opt-out and support after pause|21–22, 27, 29, 36|68, 70, 83|
|Match and revise demand, miss target, withdraw, avoid premature charge, preserve committed price|23–25, 28, 31, 36|70|
|Supplier eligibility and privacy, incompatible work, capacity, extra charges, dispute and failure|23–25, 28–31, 36, 40|70, 81|
|Existing discount, lower alternative, regional offer, unknown or incompatible benchmark, replayed refunds|10–14, 29–36|65, 70, 81|
|Optional pass, paper fallback, failed delivery, reminder and private wallet access|17–18, 21, 29, 37|69–70|
|Gift discounts, vouchers, provider outage, next purchase, travel exclusions, private records and credits|43–46|78, 81|
|Two separate experiments, assignment before contact, refusal, failed delivery, delayed use, crowding and cohort export|10–14, 21, 26, 38–39, 47, 64|65, 80, 83|
|First use vs return, 90-day repeat, full acquisition cost, receipt vs sale, contribution without property cross-subsidy|29–30, 38, 40, 47, 64|80, 82|
|First quote or support, revision, withdrawal cost, lower offer, right to decline and named permission|16, 27, 38, 41–42|71–72, 84|
|Existing agent, seller decision, direct offer, attribution conflict, reassignment and settlement|19, 41–42, 46, 48–54|71–72, 84|
|Agent selection, inspections, overdue service, amendments, photography, complaint and review|19, 48–50, 53–57|79, 84|
|Ambiguous email, protected instruction, payment redirection, stale replies, duplicate webhook and isolation|53, 55–63|79|
|Rural ownership, related developer, option, staged acquisition, joint venture and agency subscription|No implemented end-to-end path|73–77, 85|
|Expansion, concentration, self-funding, professional referrals, governance and solvency|38, 40, 47, 64 test the input arithmetic only|65, 78, 80, 82, 85|

### T01–T09 crosswalk

|Existing group|GTM cases|
|---|---|
|T01|04–07, 19|
|T02|08–15, 18–23, 26–27|
|T03|23–25, 31|
|T04|20, 28, 31|
|T05|29–36, 40|
|T06|17–18, 37, 69|
|T07|15, 21–22, 26–27, 39, 83|
|T08|16, 19, 38, 41–42, 46, 48–63|
|T09|21, 26, 38–39, 47, 64, 80|

The two clocks matter. Operational buying reports use household activation for their observation windows. The comparison worksheet measures first use from assignment, then a later useful action from first use. Do not substitute either denominator for the other. The report API and the worksheet oracle are checked separately. Product parity and a controlled field test remain open.
