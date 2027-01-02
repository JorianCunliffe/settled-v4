# Settled operations v1

[OpenAPI 3.1](openapi.json) · [HTTP regression](../../scripts/test-ops.ts) · [GTM suite](../../scripts/gtm/README.md)

The base URL is `https://www.settled360.com/api/ops/v1`. Deployment leaves this API off. An anonymous health request should receive 503 `operations_disabled` until activation. A disabled control takes precedence over authentication. Once enabled, use a server-side HTTPS client with `Authorization: Bearer <service credential>`. Browser sessions, demo logins, cron secrets and mail keys grant no API access.

## What to inspect

|GET path|What it can tell you|
|---|---|
|`/health`|Version, build, database connection, credential type and capabilities, buying gates and whether commands are available|
|`/providers`|Local configuration flags and available simulations. Every vendor remains unverified. No probe, purchase or message occurs.|
|`/workflows?stuck=true&limit=25`|One scoped collection of managed sales, bookings or the synthetic lab. Optional `stage` and `stuck` filters apply to each scanned page. Pass `next` as `after` until null, including after an empty page. Limits are 1–50.|
|`/workflows/{id}`|Current stage and opaque revision, exceptions, task owners, missing evidence, promises and delivery status. Acknowledgement records who is investigating. It never confirms service.|
|`/pool`|Current sponsor enablement, host state, buying window, pool stage, offer revision and closing time for the bound pool|
|`/audit?resource={id}`|This credential's plans and commits on a still-visible resource. The actor is a credential UUID. Use `before` with `next` for older events. The secured database retains the accountable staff ID.|
|`/jobs` and `/jobs/{id}`|Synthetic worker results belonging to this lab credential. List with `limit` and `after`.|

All successes include `mode`, `source` and `result`. Responses are private and uncached. GETs consume quota only. They never tick the campaign clock, create a workspace, dispatch or migrate. Treat identifiers as confidential. The API omits addresses, prices, member details, contact information, attachments, quotes, message bodies, private notes and proof text.

Managed campaigns include intake, matching, appointment, preparation, listing readiness, live marketing, offers and settlement. The service uses campaign visibility and attention rules for both storage formats. Check overdue stage targets, inspection reports, photography holds, outstanding commitments, the last ten transitions and up to 25 failed or delayed mail items. For bookings check deadlines, service and payment evidence, proposed changes, disputes, returns and failed notifications. An open exception may remain flagged during investigation. Do not interpret a missing failure as evidence of delivery. Global legacy demo journeys, unaffiliated sales without an organisation, personal comparisons, individual pre-order interests and standalone account recovery records lack a safe tenant projection here. Use the authorised product workflows for those.

## Commands and limits

Send JSON to `POST /plans` with a fresh UUID in `Idempotency-Key`. Supply the current resource UUID, stage, revision, an action and a reason code. Review the returned effect. A plan reserves its key and audit record for that credential. It expires after five minutes. Apply it only after authorisation by sending `POST /commits` with the **same UUID**, the returned `plan` and `approve: true`. Never use a new key to resolve an uncertain commit. Repeat the identical commit, then read the workflow and audit. A committed replay returns the original receipt with `replayed: true`. Plan and commit each check access. Competing commands are serialised by credential and underlying resource locks.

|Action and required scope of the same name|Guard and effect|
|---|---|
|`acknowledge`, `release`|Claim an unassigned stuck item for internal triage, or release your own claim. No change to evidence or delivery.|
|`escalate`|An overdue, unconfirmed booked order can open one internal case. No supplier contact.|
|`assign`|An admin can assign the one coordinator already named on the credential. The target must still be staff. Active listings, direct and sold cases are excluded.|
|`advance`, `reopen`|Only the assigned coordinator can move a managed intake to matching after tasks are complete or return matching to intake. Reopening resets the stage checklist. Assignment and both moves require a different admin's approval. No agent appointment, listing, offer decision, mandate or settlement.|
|`retry`|Synthetic only. Supply a failed confirmation's `message` UUID. Requires the delivery grant, a valid booking, fewer than three attempts, no suppression or dispute and outbound disabled. Only requeues. Never retry uncertain delivery automatically.|
|`fixture`|Synthetic lab only. Supply a provider and scenario from `/providers`. The plan can be inspected without committing.|
|`enqueue`|Synthetic lab only. Supply `suite` of `contracts` or `fees`. Commit creates a durable job with the plan UUID.|

Allowed reasons are `overdue`, `delivery_failure`, `staff_handover`, `approved_review` and `regression`. No free-form instructions, destination URLs, scripts or SQL are accepted. Other financial, property, consent, access and provider decisions remain with their current authorised human workflows.

## Worked recovery

The following client fragments use Node 24 in a trusted process. Inject the service secret directly from the approved secret manager. Disable request logging and automatic redirects. Never put credentials into a prompt, URL, shell history or repository. The local isolated HTTP test runs these paths with disposable secrets.

```js
import { randomUUID } from "node:crypto"
const base = "https://www.settled360.com/api/ops/v1"
async function call(path, body, key) {
  const headers = {Authorization: "Bearer " + process.env.SETTLED_SERVICE_TOKEN}
  if (body) Object.assign(headers, {"Content-Type": "application/json", "Idempotency-Key": key})
  const r = await fetch(base + path, {method: body ? "POST" : "GET", headers,
    body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(10000)})
  const response = await r.json()
  if (!r.ok) throw Error(response.code)
  return response.result
}
const page = await call("/workflows?stuck=true&stage=booked")
const order = page.items.find(w => w.alerts.includes("confirmation_overdue"))
if (!order) throw Error("Check further pages or stop")
const key = randomUUID()
const draft = await call("/plans", {resource: order.id, revision: order.revision,
  stage: order.stage, action:"escalate", reason:"overdue"}, key)
```

Stop for review. Confirm the booking, absent confirmation and `open_internal_case` effect. Only for an approved escalation, in the same secure client context, run the following.

```js
const receipt = await call("/commits", {plan:draft.plan, approve:true}, key)
const latest = await call("/workflows/" + order.id)
const audit = await call("/audit?resource=" + order.id)
if (!latest.tasks.some(t => t.kind === "unconfirmed") ||
    !audit.items.some(a => a.plan === receipt.plan && a.phase === "committed"))
  throw Error("Reconcile manually")
```

**Fixture recovery** uses the local lab only. The automated test starts the loopback server at `http://127.0.0.1:3436/api/ops/v1`. With that base and a separate disposable lab credential, read the lab resource and request a `fixture` plan with `provider: "resend"` and `scenario: "timeout"`. Expect `effect.sample.simulatedStatus` 504 and `outcome` of `reconcile`. Repeat with a fresh key and `scenario: "success"` to inspect the simulated recovery. A duplicate includes two events with the same identifier and one unique observation. These are application-level examples. The outer HTTP success means the simulation ran. It never proves vendor acceptance, DNS, inbox delivery, real billing, signatures, devices or transport compatibility.

## Try it without subscriptions

Use the same clean GTM machine. Run `bash scripts/gtm/run.sh --ops-lab` and take the private run directory from the first line. Wait for `Local operations lab ready` in `logs/operations.log`. The local server stays open for up to ten minutes while a worker processes named jobs. In a second terminal, set `RUN` to that directory. Use curl's file header syntax to keep the disposable token out of history and process arguments.

```sh
API=http://127.0.0.1:3436/api/ops/v1
curl --noproxy '*' -fsS -H "@$RUN/order.header" "$API/workflows?stuck=true"
curl --noproxy '*' -fsS -H "@$RUN/lab.header" "$API/providers"
```

Use the order header for the worked example and choose the overdue item without an existing case. The lab header permits fixture plans, named jobs and audit. These private files must stay on this computer. Do not expose the port or forward the headers. To finish early run `touch "$RUN/finish-lab"`. Normal shutdown removes both headers and revokes the lab credentials. If interrupted, stop the isolated processes and discard the private run directory after checking its identity.

## Provision after separate approval

1. Confirm the project, staff account, database, deployment and recovery point independently. Rehearse on a disposable database. Keep credentials out of preview deployments. The application needs its existing server signing configuration and non-demo staff directory. Keep the mail, payout and membership controls unchanged. For an order key the existing buying schema and an unexpired coordinator grant on the exact pool are also required.
2. An authorised database administrator can apply [001.sql](../../db/operations/001.sql) once on the identified database. It creates an empty schema with no staff or environment grants. Restrict database access. Use a separate provisioning identity for the key table, environment marker and plan approval field. Protect the audit table against update and delete. Retain audit and plan records per the approved retention policy.
3. Only after live activation approval, insert the singleton `live` marker in `ops.environment`. Never retag a copied fixture database. Use `OPS_MODE=live` and `OPS_ENABLED=true` only on Vercel production. Leave `OPS_COMMANDS` unset for read-only operation. Live mode rejects preview. Synthetic mode requires the GTM runner's isolated loopback database, its exact server data directory, a synthetic marker, no Vercel environment and outbound off.
4. Generate a unique secret inside the service vault using `ops_` plus 32 random bytes encoded as unpadded base64url. Store it only in the calling service's vault. Register the lowercase SHA-256 hex digest of the complete token. Use bound parameters from a secure administration client. The example grants only monitoring on one organisation. Do not reuse an owner account or grant a wildcard. Assign each service its own credential, accountable staff sponsor and revocation owner.

```sql
INSERT INTO ops.keys(digest,principal,role,kind,tenant,scopes,expires)
VALUES ($1,$2,'admin','sale',$3,ARRAY['read','audit'],now()+interval '1 day')
RETURNING id;
```

5. `principal` is the immutable phone-directory ID of a current staff user. Configured organisation-owner overrides cannot be used. A coordinator sale key sees only assigned sales within its tenant. For `order` specify one host ID as tenant and a nonempty pool ID. The API rechecks the pool grant. A synthetic `lab` key requires an admin. Expiry cannot exceed 30 days from issuance. To rotate, insert a new record with a fresh secret, test health, switch the client and set `revoked=now()` on the old ID. Revoke immediately on suspected compromise. Avoid editing grants in place.
6. Enable `OPS_COMMANDS=true` only after reviewing the exact verbs on a separate command credential. A second admin must independently inspect the plans row, staff identity, immutable delegate, scope, action, reason, stage, revision, task evidence and expiry for each sale change. Record approval through the restricted administration client only after that person signs off. Bind the authenticated reviewer ID from the trusted approval system. Never accept it from the requesting assistant.

```sql
UPDATE ops.plans p SET approved_by=$2 FROM ops.keys k
WHERE p.id=$1 AND p.credential=k.id AND k.principal<>$2
AND p.expires>clock_timestamp() AND p.result IS NULL AND p.approved_by IS NULL
AND p.body=$3::jsonb RETURNING p.id;
```

Exactly one row must match the reviewed body. The API independently checks the reviewer's current admin role at commit. No approval endpoint or key minting route is exposed.

## Run and recover

Run `bash scripts/gtm/run.sh` from a clean checkout using the [GTM prerequisites](../../scripts/gtm/README.md). Reserve loopback port 3436 as well. Check `status` for `PASS operations` and inspect `logs/operations.log` for OPS01–OPS03 alongside the separate GTM matrix. The runner owns the cluster and exercises the job worker. Inside that isolated environment `node --import tsx scripts/ops-worker.ts` processes at most one job with a row lock. Up to five queued jobs per credential are permitted. Jobs expire after ten minutes without a worker. The two named suites run fixed offline assertions only. The full browser and database suite stays outside HTTP and Vercel.

- **401 or 403** Check expiry, revocation, sponsor, assigned role, pool grant, scopes, command switch and approval. Never widen access to resolve an error.
- **404 or 409** Verify tenant, fetch a fresh revision, inspect tasks and resolve the named conflict. `storage_review_required` requires the normal campaign storage migration review. Never force a transition.
- **413, 415 or 422** Use a small JSON object with the exact schema, no unknown fields, no Origin header and a UUID key.
- **429 or 503** Wait for the next minute after 90 requests per credential, check queue capacity, or verify the switch, database marker and connection. Reconcile an uncertain write with the same key.
- **Rollback** Revoke affected credentials immediately. Disable commands first, then the API, and redeploy the last known-good application through the existing project if needed. Stop workers, preserve audit and reconcile any committed case, assignment or stage before corrective action. A code rollback cannot undo PostgreSQL changes. Restore into isolation and compare state before any approved recovery. Never truncate workflow data or disable existing booking support.
