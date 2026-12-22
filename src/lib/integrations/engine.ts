import Ajv from "ajv/dist/2020";
import addFormats from "ajv-formats";
import spec from "../../../docs/integrations/openapi.json";
import {
  canonical,
  find,
  hash,
  id,
  now,
  Problem,
  requireState,
  stamp,
  touch,
  type Workspace,
  type Models,
  type Order,
} from "./state";
import {
  checkOrder,
  draft,
  journeyId,
  pdf,
  reportFile,
  simulatedReport,
  trackOrders,
  types,
} from "./fixtures";
import {
  archive,
  modes,
  queue,
  resolveTestProperty,
  testAddress,
  testPlanning,
} from "./providers";

const validator = addFormats(new Ajv({ strict: false, validateFormats: true }));
validator.addSchema({
  $id: "https://settled.invalid/schema",
  components: spec.components,
});
export function input<T extends keyof Models>(
  name: T,
  value: unknown,
): Models[T] {
  const schema = validator.getSchema(
    "https://settled.invalid/schema#/components/schemas/" + name,
  );
  if (!schema?.(value))
    throw new Problem(400, "invalid_input", "Invalid " + name + " request.");
  return value as Models[T];
}
export function missing(): never {
  throw new Problem(404, "not_found", "This test record was not found.");
}
function version(record: { version: number }, expected: number) {
  if (record.version !== expected)
    throw new Problem(
      409,
      "stale_version",
      "This record has changed. Refresh before continuing.",
    );
}
function fixture(actual: unknown, expected: unknown) {
  if (canonical(actual) !== canonical(expected))
    throw new Problem(
      422,
      "policy_blocked",
      "Only the approved synthetic test case is available.",
    );
}
const ok = (data: unknown, status = 200) => ({ data, status });
const accepted = (data: unknown) => ok(data, 202);
function page<T extends { id: string }>(records: T[], cursor: string | null) {
  const pos = cursor ? records.findIndex((x) => x.id === cursor) + 1 : 0;
  if (cursor && !pos) missing();
  const list = records.slice(pos, pos + 30);
  return {
    list,
    nextCursor: pos + 30 < records.length ? list.at(-1)?.id : undefined,
  };
}
function completeReports(s: Workspace) {
  s.reports = s.reports.map((r) =>
    r.status === "queued" || r.status === "processing" ? simulatedReport(r) : r,
  );
}
function addEvent(
  s: Workspace,
  t: Models["Tracking"],
  event: Pick<Models["Milestone"], "kind" | "scheduledAt" | "occurredAt">,
) {
  requireState(t.status === "active");
  requireState(
    !t.latest ||
      Date.parse(event.occurredAt) >= Date.parse(t.latest.occurredAt),
    "An older event cannot replace the latest confirmation.",
  );
  requireState(Date.parse(event.occurredAt) <= Date.now() + 1000);
  const latest = {
    ...event,
    source: t.source,
    eventId: id(),
    receivedAt: now(),
  };
  t.latest = latest;
  t.lastConfirmedAt = latest.receivedAt;
  if (["completed", "cancelled"].includes(event.kind)) t.status = "closed";
  s.events[t.id].unshift(latest);
  touch(t);
}
export async function route(
  s: Workspace,
  owner: string,
  path: string[],
  post: boolean,
  body: unknown,
  url: URL,
) {
  const [root, first, service, key, action, file] = path;
  const n = path.length;
  const mode = modes(owner);
  if (post && path.join("/") === "properties/resolve") {
    const a = input("Address", body);
    const label = [
      a.streetAddress.trim() + ",",
      a.suburb.trim(),
      a.state,
      a.postcode,
    ].join(" ");
    if (!a.streetAddress.trim() || !a.suburb.trim() || label.length > 145)
      throw new Problem(400, "invalid_input", "Check the address and suburb.");
    s.matches = s.matches.filter((x) => Date.parse(x.expiresAt) > Date.now());
    const match = {
      matchedAddress: label,
      propertyId: id(),
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    if (mode.archistar && label === testAddress)
      s.bindings[match.propertyId] = {
        provider: "archistar",
        remote: await resolveTestProperty(),
      };
    s.matches.unshift(match);
    return ok({ matches: [match] });
  }
  if (root === "reports") {
    if (post && n === 2 && (first === "cma" || first === "property")) {
      const request =
        first === "cma"
          ? input("CmaOrder", body)
          : input("PropertyOrder", body);
      const product =
        first === "cma" ? "cma" : (request as Models["PropertyOrder"]).product;
      const match = s.matches.find((m) => m.propertyId === request.propertyId);
      if (!match) missing();
      if (Date.parse(match.expiresAt) <= Date.now())
        throw new Problem(
          410,
          "expired",
          "Search again to confirm this address.",
        );
      const pending = s.reports.find(
        (r) =>
          r.addressLabel === match.matchedAddress &&
          r.product === product &&
          r.status === "queued",
      );
      if (pending) return accepted(pending);
      const base = {
        ...stamp(),
        status: "queued" as const,
        provider: "archistar" as const,
        addressLabel: match.matchedAddress,
        requestedAt: now(),
      };
      const report: Models["Report"] =
        product === "cma" ? { ...base, product: "cma" } : { ...base, product };
      const remote = s.bindings[match.propertyId]?.remote;
      if (
        mode.archistar &&
        remote &&
        (product === "planning" || product === "development")
      ) {
        const facts = await testPlanning(remote, product);
        requireState(
          facts.length,
          "The provider returned no planning information.",
        );
        s.reports.unshift({
          ...base,
          product,
          status: "ready",
          version: 2,
          issuedAt: now(),
          delivery: "structured",
          facts,
          attribution: "Archistar test API",
          disclaimer:
            "Sandbox data only. Verify with council before relying on any finding.",
        });
      } else s.reports.unshift(report);
      return accepted(report);
    }
    if (!post) completeReports(s);
    if (!post && n === 1) {
      const { list, nextCursor } = page(
        s.reports,
        url.searchParams.get("cursor"),
      );
      return ok({ reports: list, nextCursor });
    }
    const r = find(s.reports, first);
    if (!post && n === 2) return ok(r);
    if (
      n === 3 &&
      ((post && service === "launch") || (!post && service === "pdf"))
    ) {
      requireState(r.status === "ready", "The report is not ready.");
      if (r.expiresAt && Date.parse(r.expiresAt) < Date.now())
        throw new Problem(410, "expired", "Report expired.");
      requireState(
        !post && r.delivery === "pdf",
        "This report opens directly in Settled.",
      );
      return ok(await reportFile(r));
    }
    missing();
  }
  // The existing journey is shared sample data. Never bind these actions to arbitrary journey IDs.
  if (root !== "journeys" || first !== journeyId) missing();
  if (!post && service === "services" && n === 3) {
    const cursor = url.searchParams.get("cursor");
    const all = [
      ...s.signatures,
      ...s.checks,
      ...s.trackers.filter((x) => x.status !== "revoked"),
    ].sort(
      (a, b) =>
        b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
    );
    const { list, nextCursor } = page(all, cursor);
    const visible = (v: { id: string }) => list.some((x) => x.id === v.id);
    return ok({
      signatures: s.signatures.filter(visible),
      checks: s.checks.filter(visible),
      trackers: s.trackers.filter(visible),
      nextCursor,
    });
  }
  if (!post && service === "test-kit") {
    if (n === 4 && Object.hasOwn(types, key))
      return ok((await draft(key as Order["purpose"], s.quote)).bytes);
    if (n !== 3) missing();
    const orders = await Promise.all(
      (Object.keys(types) as Order["purpose"][]).map(
        async (p) => (await draft(p, s.quote)).order,
      ),
    );
    return ok({
      orders,
      checkOrder,
      trackOrders,
      modes: mode,
      approved: s.signatures.some(
        (x) =>
          x.order.quoteVersionId === "quote_" + s.quote &&
          x.status === "completed",
      ),
      testCases: s.checks.filter((x) => !s.bindings[x.id]).map((x) => x.id),
      pendingOwners: s.pendingOwners,
      simulatedEnvelopes: s.signatures
        .filter((x) => !s.bindings[x.id])
        .map((x) => x.id),
    });
  }
  if (post && service === "simulate" && n === 4) {
    if (key === "revise") {
      fixture(body, { quoteVersionId: "quote_" + s.quote });
      for (const x of s.signatures.filter(
        (x) =>
          x.order.quoteVersionId === "quote_" + s.quote && x.status === "sent",
      )) {
        requireState(!s.bindings[x.id], "Void the sandbox envelope first.");
        x.status = "voided";
        touch(x);
      }
      requireState(
        !s.signatures.some(
          (x) =>
            x.order.quoteVersionId === "quote_" + s.quote &&
            ["queued", "reconciling", "void_pending"].includes(x.status),
        ),
      );
      s.quote++;
      return ok({ revision: s.quote });
    }
    const v = body as { id: string; expectedVersion: number };
    if (!v || typeof v.id !== "string") missing();
    fixture(body, { id: v.id, expectedVersion: v.expectedVersion });
    if (Object.hasOwn(s.bindings, v.id)) missing();
    if (key === "sign" || key === "decline") {
      const sig = find(s.signatures, v.id);
      version(sig, v.expectedVersion);
      requireState(sig.status === "sent");
      if (key === "decline") sig.status = "declined";
      else {
        const doc = await draft(sig.order.purpose, s.quote);
        fixture(sig.order, doc.order);
        archive(
          s,
          sig,
          await pdf(types[sig.order.purpose], [
            ...doc.lines,
            "Simulated signature: Jordan Lee",
          ]),
          await pdf("Simulated completion certificate", [
            sig.id,
            "Test seller: Jordan Lee",
            now(),
            "Original SHA256",
            sig.order.document.sha256,
          ]),
        );
      }
      touch(sig);
      return ok(sig);
    }
    if (key === "submit" || key === "beneficiary") {
      const c = find(s.checks, v.id);
      version(c, v.expectedVersion);
      if (key === "beneficiary") {
        requireState(
          c.status === "in_review" &&
            c.partyId === "trust_1" &&
            s.pendingOwners.includes(c.id),
        );
        s.pendingOwners = s.pendingOwners.filter((k) => k !== c.id);
        touch(c);
        return ok(c);
      }
      requireState(c.status === "action_required");
      c.status = "in_review";
      touch(c);
      return ok(c);
    }
    const t = find(s.trackers, v.id);
    requireState(t.status === "active");
    version(t, v.expectedVersion);
    if (t.source !== "pexa" || !["reschedule", "settle"].includes(key))
      missing();
    addEvent(s, t, {
      kind: key === "settle" ? "completed" : "rescheduled",
      occurredAt: now(),
      ...(key === "reschedule"
        ? {
            scheduledAt: new Date(
              Date.parse(t.latest!.scheduledAt!) + 86400000,
            ).toISOString(),
          }
        : {}),
    });
    return ok(t);
  }
  if (service === "signatures") {
    if (post && n === 3) {
      const order = input("SignatureOrder", body);
      const doc = await draft(order.purpose, s.quote);
      fixture(order, doc.order);
      requireState(
        !s.signatures.some(
          (x) =>
            x.order.document.sha256 === order.document.sha256 &&
            !["declined", "voided", "expired"].includes(x.status),
        ),
        "That document has already been issued.",
      );
      const sig: Models["Signature"] = {
        ...stamp(),
        journeyId,
        provider: "docusign",
        order,
        status: mode.docusign ? "queued" : "sent",
      };
      s.signatures.unshift(sig);
      if (mode.docusign) {
        s.bindings[sig.id] = { provider: "docusign" };
        queue(s, sig.id, "send");
      }
      return accepted(sig);
    }
    const sig = find(s.signatures, key);
    if (n === 4 && !post) return ok(sig);
    if (n === 5 && post && action === "void") {
      version(sig, input("VoidOrder", body).expectedVersion);
      requireState(sig.status === "sent");
      if (s.bindings[key]) {
        sig.status = "void_pending";
        queue(s, key, "void");
      } else sig.status = "voided";
      touch(sig);
      return accepted(sig);
    }
    if (
      n === 6 &&
      !post &&
      action === "files" &&
      (file === "signed" || file === "certificate")
    ) {
      const ref = sig[file];
      requireState(sig.status === "completed" && ref);
      const bytes = Buffer.from(s.assets[ref.documentId], "base64");
      requireState(hash(bytes) === ref.sha256);
      return ok(bytes);
    }
  }
  if (service === "aml-checks") {
    if (post && n === 3) {
      const order = input("CheckOrder", body);
      fixture(order, {
        ...checkOrder,
        entityKind: order.entityKind,
        partyId: order.entityKind === "trust" ? "trust_1" : checkOrder.partyId,
      });
      requireState(
        ["individual", "trust"].includes(order.entityKind),
        "Use an individual or trust test case.",
      );
      requireState(
        !s.checks.some((c) => c.status !== "closed"),
        "An identity check is already open.",
      );
      const real = mode.bronid && order.entityKind === "individual";
      const c: Models["Check"] = {
        ...stamp(),
        journeyId,
        partyId: order.partyId,
        side: order.side,
        status: real ? "queued" : "action_required",
      };
      s.checks.unshift(c);
      if (order.entityKind === "trust") s.pendingOwners.push(c.id);
      if (real) {
        s.bindings[c.id] = { provider: "bronid" };
        queue(s, c.id, "form");
      }
      return accepted(c);
    }
    const c = find(s.checks, key);
    if (n === 4 && !post) return ok(c);
    if (n === 5 && post && action === "launch") {
      requireState(c.status === "action_required");
      const token = id(),
        until = Date.now() + 120000;
      s.grants[token] = { checkId: key, until };
      return ok({
        url: new URL("/api/integrations/v1/continue/" + token, url).href,
        expiresAt: new Date(until).toISOString(),
      });
    }
    if (n === 5 && post && action === "reviews") {
      const review = input("Review", body);
      version(c, review.expectedVersion);
      requireState(c.status === "in_review");
      // Simulated decisions are confined to the owner's synthetic workspace.
      requireState(
        !s.bindings[key],
        "Review a provider case in the sandbox portal.",
      );
      fixture(review.policyVersionId, checkOrder.policyVersionId);
      fixture(review.evidenceId, c.id);
      if (review.decision === "satisfied")
        requireState(
          !s.pendingOwners.includes(c.id),
          "Verify the sample beneficial owner first.",
        );
      const record = {
        checkId: key,
        version: c.version + 1,
        reviewId: id(),
        decision: review.decision,
        reviewedAt: now(),
        reviewerId: owner,
      };
      c.status =
        review.decision === "request_information"
          ? "action_required"
          : review.decision === "escalate"
            ? "in_review"
            : "closed";
      touch(c);
      s.reviews.push(record);
      return ok(record, 201);
    }
  }
  if (service === "settlement-trackers") {
    if (post && n === 3) {
      const order = input("TrackOrder", body);
      fixture(
        order,
        trackOrders.find((x) => x.source === order.source),
      );
      requireState(
        !s.trackers.some((t) => t.status === "active"),
        "Revoke the existing connection first.",
      );
      const t: Models["Tracking"] = {
        ...stamp(),
        journeyId,
        source: order.source,
        status: "active",
      };
      s.trackers.unshift(t);
      s.events[t.id] = [];
      if (t.source === "pexa")
        addEvent(s, t, {
          kind: "scheduled",
          occurredAt: now(),
          scheduledAt: new Date(Date.now() + 21 * 86400000).toISOString(),
        });
      return accepted(t);
    }
    const t = find(s.trackers, key);
    if (t.status === "revoked")
      throw new Problem(410, "expired", "Tracking revoked.");
    if (!post && n === 4) return ok(t);
    if (n === 5 && action === "revoke" && post) {
      version(t, input("Stop", body).expectedVersion);
      t.status = "revoked";
      delete t.latest;
      touch(t);
      return ok(t);
    }
    if (n === 5 && action === "events") {
      if (!post) {
        const { list, nextCursor } = page(
          s.events[key].map((x) => ({ id: x.eventId, value: x })),
          url.searchParams.get("cursor"),
        );
        return ok({ events: list.map((x) => x.value), nextCursor });
      }
      const event = input("RecordMilestone", body);
      requireState(t.source === "practitioner");
      fixture(event.evidenceId, "practice_confirmation");
      version(t, event.expectedVersion);
      addEvent(s, t, {
        kind: event.kind,
        occurredAt: event.occurredAt,
        scheduledAt: event.scheduledAt,
      });
      return ok(t);
    }
  }
  missing();
}
