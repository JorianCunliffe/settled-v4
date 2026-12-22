import { createHmac, timingSafeEqual } from "node:crypto";
import { draft } from "./fixtures";
import {
  find,
  hash,
  id,
  now,
  Problem,
  touch,
  transaction,
  type Job,
  type Models,
  type Workspace,
} from "./state";

export const sandboxOwner = () =>
  process.env.SETTLED_TEST_ACCOUNT &&
  process.env.AUTH_SECRET &&
  process.env.SETTLED_TEST_ACCOUNT !== "demo-seller" &&
  process.env.VERCEL_ENV !== "production"
    ? hash("session:" + process.env.SETTLED_TEST_ACCOUNT)
    : undefined;
export function modes(owner: string) {
  const enabled = owner === sandboxOwner();
  const e = process.env;
  return {
    docusign: !!(
      enabled &&
      e.DOCUSIGN_DEMO_TOKEN &&
      e.DOCUSIGN_DEMO_ACCOUNT &&
      e.DOCUSIGN_DEMO_RECIPIENT
    ),
    bronid: !!(enabled && e.BRONID_TEST_UID && e.BRONID_TEST_KEY),
    archistar: !!(enabled && e.ARCHISTAR_TEST_KEY),
  };
}
function unavailable(): never {
  throw new Problem(
    503,
    "provider_unavailable",
    "Test provider unavailable. Check sandbox access before retrying.",
  );
}
async function call(
  url: string,
  headers: Record<string, string>,
  body?: object,
  method = body ? "POST" : "GET",
) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) unavailable();
  return res;
}
export const testAddress = "38 Cintra Road, Bowen Hills QLD 4006";
async function archistar(action: string, data: object) {
  try {
    const res = await call(
      "https://api.archistar.ai/v1/property/" + action,
      { "x-api-key": process.env.ARCHISTAR_TEST_KEY! },
      data,
    );
    return (await res.json()).result;
  } catch {
    return unavailable();
  }
}
// The provider publishes a fixed list of sandbox addresses. Never transmit a user search.
export async function resolveTestProperty() {
  const result = await archistar("suggest", {
    streetAddress: "38 Cintra Road",
    suburb: "Bowen Hills",
    state: "QLD",
    postCode: 4006,
  });
  if (
    !result?.propertyID ||
    !String(result.matchedAddress).toLowerCase().includes("38 cintra road") ||
    !String(result.matchedAddress).includes("4006")
  )
    unavailable();
  return String(result.propertyID);
}
export async function testPlanning(
  propertyID: string,
  product: "development" | "planning",
) {
  const result = await archistar(
    product === "planning" ? "planning-essentials" : "development-potential",
    { propertyID },
  );
  const property = result?.Property;
  if (property?.propertyID !== propertyID) unavailable();
  const info = property.property_planning_details;
  const rows = [
    ["Zone", info?.zoning?.label],
    ["Lot", property.property_details?.lot_identifier],
    ["Area (m²)", property.property_details?.property_area_m2],
    ...(info?.overlays ?? [])
      .slice(0, 3)
      .map((o: { key: string; value: string }) => [o.key, o.value]),
  ];
  return rows
    .filter(([, v]) => v != null)
    .map(([k, v]) => ({
      topic: String(k).slice(0, 200),
      detail: String(v).slice(0, 200),
      asOf: now().slice(0, 10),
      finding: "identified" as const,
      source: "Archistar test response",
    }));
}
function envelope(path: string, body?: object, method?: string) {
  const acct = encodeURIComponent(process.env.DOCUSIGN_DEMO_ACCOUNT!);
  return call(
    "https://demo.docusign.net/restapi/v2.1/accounts/" +
      acct +
      "/envelopes" +
      path,
    { Authorization: "Bearer " + process.env.DOCUSIGN_DEMO_TOKEN },
    body,
    method,
  );
}
function bron(path: string, body?: object) {
  return call(
    "https://dev.bronid.com/v5/" + path,
    {
      Authorization:
        "ApiKey " +
        process.env.BRONID_TEST_UID +
        ":" +
        process.env.BRONID_TEST_KEY,
    },
    body,
  );
}
async function download(path: string) {
  const bytes = Buffer.from(await (await envelope(path)).arrayBuffer());
  if (bytes.length > 5_000_000 || bytes.subarray(0, 5).toString() !== "%PDF-")
    unavailable();
  return bytes;
}
export function archive(
  store: Workspace,
  s: Models["Signature"],
  signed: Buffer,
  certificate: Buffer,
) {
  function put(bytes: Buffer) {
    const documentId = id();
    store.assets[documentId] = bytes.toString("base64");
    return {
      documentId,
      revision: s.order.document.revision,
      sha256: hash(bytes),
    };
  }
  s.signed = put(signed);
  s.certificate = put(certificate);
  s.completedAt = now();
  s.status = "completed";
}
export function queue(store: Workspace, key: string, kind: Job["kind"]) {
  if (!store.jobs.some((j) => j.id === key && j.state !== "uncertain"))
    store.jobs.push({ id: key, kind, state: "waiting" });
}
async function execute(
  owner: string,
  job: Job,
  remote?: string,
  order?: Models["SignatureOrder"],
): Promise<(s: Workspace) => void> {
  const mode = modes(owner);
  if (job.kind === "form" || job.kind === "refreshCheck") {
    if (!mode.bronid) unavailable();
    if (job.kind === "form") {
      const r = await (
        await bron("forms", {
          country: "AUS",
          type: "individual",
          userId: job.id,
        })
      ).json();
      const link = new URL(r.data.formUrl);
      if (!r.trace || link.origin !== "https://forms-preview.bronid.com")
        unavailable();
      return (s) => {
        const c = find(s.checks, job.id);
        Object.assign(s.bindings[job.id], {
          remote: r.trace,
          formUrl: link.href,
        });
        c.status = "action_required";
        touch(c);
      };
    }
    if (!remote) unavailable();
    const r = await (
      await bron("verifications/" + encodeURIComponent(remote))
    ).json();
    const status = r.data?.verificationStatus;
    if (!status) unavailable();
    return (s) => {
      const c = find(s.checks, job.id);
      if (c.status === "closed") return;
      c.status = ["new", "info"].includes(status)
        ? "action_required"
        : status === "pending"
          ? "processing"
          : "in_review";
      touch(c);
    };
  }
  if (!mode.docusign || !order) unavailable();
  if (job.kind === "send") {
    const doc = await draft(order.purpose, order.document.revision);
    if (hash(doc.bytes) !== order.document.sha256) unavailable();
    const r = await (
      await envelope("", {
        emailSubject: "Settled sandbox • fictional document only",
        status: "sent",
        documents: [
          {
            documentBase64: doc.bytes.toString("base64"),
            fileExtension: "pdf",
            documentId: "1",
            name: "Test agreement",
          },
        ],
        recipients: {
          signers: [
            {
              email: process.env.DOCUSIGN_DEMO_RECIPIENT,
              name: "Settled Test Seller",
              recipientId: "1",
              routingOrder: "1",
              tabs: {
                signHereTabs: [
                  { anchorString: "/sn1/", anchorIgnoreIfNotPresent: "false" },
                ],
              },
            },
          ],
        },
      })
    ).json();
    if (!r.envelopeId) unavailable();
    return (s) => {
      s.bindings[job.id].remote = r.envelopeId;
      const record = find(s.signatures, job.id);
      record.status = "sent";
      touch(record);
    };
  }
  if (!remote) unavailable();
  const path = "/" + encodeURIComponent(remote);
  if (job.kind === "void")
    await envelope(
      path,
      { status: "voided", voidedReason: "Withdrawn by test operator" },
      "PUT",
    );
  const info = await (await envelope(path)).json();
  if (info.envelopeId !== remote) unavailable();
  const evidence =
    info.status === "completed"
      ? await Promise.all([
          download(path + "/documents/1"),
          download(path + "/documents/certificate"),
        ])
      : null;
  return (s) => {
    const record = find(s.signatures, job.id);
    if (evidence) archive(s, record, evidence[0], evidence[1]);
    else if (["declined", "voided"].includes(info.status))
      record.status = info.status;
    else if (record.status !== "void_pending") record.status = "sent";
    touch(record);
  };
}
// Claim before I/O. A timeout on a write never blindly resends an envelope or a check.
export async function dispatch(owner: string, refresh = false) {
  const work = await transaction(owner, (s) => {
    if (refresh) {
      // Recover missed callbacks on a deliberate status read. Avoid repeated provider polls.
      for (const [key, binding] of Object.entries(s.bindings)) {
        if (!binding.remote || binding.provider === "archistar") continue;
        const signing = binding.provider === "docusign";
        const interval = signing ? 20 * 60000 : 60000;
        if (Date.now() - (binding.lastRead ?? 0) < interval) continue;
        const open = signing
          ? s.signatures.some(
              (x) =>
                x.id === key &&
                ["sent", "reconciling", "void_pending"].includes(x.status),
            )
          : s.checks.some((x) => x.id === key && x.status !== "closed");
        if (open) queue(s, key, signing ? "refreshSignature" : "refreshCheck");
      }
    }
    for (const j of s.jobs) {
      if (
        j.state === "running" &&
        Date.now() - Date.parse(j.startedAt!) > 60000
      ) {
        j.state = "uncertain";
        const sig = s.signatures.find((x) => x.id === j.id);
        if (sig) {
          sig.status = "reconciling";
          touch(sig);
        }
        const check = s.checks.find((x) => x.id === j.id);
        if (check) {
          check.status = "unavailable";
          touch(check);
        }
      }
    }
    const job = s.jobs.find((j) => j.state === "waiting");
    if (!job) return;
    job.state = "running";
    s.bindings[job.id].lastRead = Date.now();
    job.startedAt = now();
    return {
      job,
      remote: s.bindings[job.id].remote,
      order: s.signatures.find((x) => x.id === job.id)?.order,
    };
  });
  if (!work) return;
  const { job } = work;
  const apply = await execute(owner, job, work.remote, work.order).catch(
    () => null,
  );
  await transaction(owner, (s) => {
    const entry = s.jobs.find(
      (x) => x.id === job.id && x.startedAt === job.startedAt,
    );
    if (!entry || entry.state !== "running") return;
    if (apply) {
      apply(s);
      s.jobs = s.jobs.filter((x) => x.id !== job.id);
    } else {
      entry.state = "uncertain";
      const sig = s.signatures.find((x) => x.id === job.id);
      if (sig) {
        sig.status = "reconciling";
        touch(sig);
      }
      const c = s.checks.find((x) => x.id === job.id);
      if (c) {
        c.status = "unavailable";
        touch(c);
      }
    }
  });
}
function same(a: string, b: string) {
  return (
    !!a &&
    !!b &&
    Buffer.byteLength(a) === Buffer.byteLength(b) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  );
}
export function validHook(provider: string, headers: Headers, body: string) {
  const key =
    provider === "bronid"
      ? process.env.BRONID_TEST_WEBHOOK_KEY
      : provider === "docusign"
        ? process.env.DOCUSIGN_DEMO_HMAC
        : undefined;
  if (!key) return false;
  const mac = createHmac("sha256", key).update(body);
  if (provider === "bronid")
    return (
      headers.get("x-bronid-signature-version") === "2" &&
      same(
        headers.get("x-bronid-signature") ?? "",
        "sha256=" + mac.digest("hex"),
      )
    );
  const expected = mac.digest("base64");
  return Array.from(headers).some(
    ([k, v]) => /^x-docusign-signature-\d+$/.test(k) && same(v, expected),
  );
}
