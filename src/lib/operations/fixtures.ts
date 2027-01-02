import { z } from "zod";
import { settlement } from "../campaigns/commission";

export const providers = {
  archistar: "report_ready",
  landchecker: "planning_ready",
  docusign: "envelope_complete",
  annature: "envelope_complete",
  bronid: "review_complete",
  infotrack: "review_complete",
  pexa: "milestone_recorded",
  resend: "delivery_received",
  smtp: "message_received",
  twilio: "challenge_verified",
  apple: "pass_saved",
  google: "pass_saved",
  rewards: "voucher_reserved",
  travel: "inventory_held",
  supplier: "slot_confirmed",
  payment: "receipt_recorded",
  blob: "asset_scanned",
  portals: "metrics_received",
  analysis: "review_suggested",
} as const;
export const scenarios = [
  "success",
  "pending",
  "error",
  "timeout",
  "rate_limit",
  "duplicate",
  "webhook",
  "malformed",
] as const;
export const labId = "00000000-0000-4000-8000-000000000001";
export const fixtureInput = z
  .object({
    provider: z.enum(
      Object.keys(providers) as [
        keyof typeof providers,
        ...(keyof typeof providers)[],
      ],
    ),
    scenario: z.enum(scenarios),
  })
  .strict();

// Normalised application boundary. No vendor SDK, persistence, dispatch or credential access.
export function simulate({ provider, scenario }: z.infer<typeof fixtureInput>) {
  const ref = "synthetic-" + provider;
  const status = {
    success: 200,
    pending: 202,
    error: 503,
    timeout: 504,
    rate_limit: 429,
    duplicate: 200,
    webhook: 200,
    malformed: 502,
  }[scenario];
  const event = {
    eventId: ref + "-1",
    reference: ref,
    type: providers[provider],
  };
  const events =
    scenario === "duplicate"
      ? [event, event]
      : scenario === "webhook"
        ? [event]
        : [];
  const unique = new Set(events.map((e) => e.eventId));
  return {
    source: "fixture",
    mode: "synthetic",
    provider,
    scenario,
    simulatedStatus: status,
    payload:
      scenario === "malformed"
        ? { unexpected: true }
        : status >= 400
          ? { error: scenario }
          : status === 202
            ? { reference: ref, state: "pending" }
            : event,
    retryAfterSeconds: status === 429 ? 60 : null,
    events,
    uniqueEvents: unique.size,
    outcome:
      status === 502
        ? "reject"
        : status === 504
          ? "reconcile"
          : status >= 400
            ? "backoff"
            : status === 202
              ? "poll"
              : events.length
                ? "review_once"
                : "simulated_success",
  };
}
export function runSuite(suite: "fees" | "contracts") {
  let assertions = 0;
  function expect(ok: boolean) {
    if (!ok) throw Error("fixture_failed");
    assertions++;
  }
  if (suite === "fees") {
    const result = settlement(1000000, false, true, 200);
    expect(result.commission.total === 20000 && result.fee === 7000);
    expect(result.benefit === 2000);
    expect(result.commission.agent === 13000);
  } else {
    for (const provider of Object.keys(
      providers,
    ) as (keyof typeof providers)[]) {
      const sample = (scenario: (typeof scenarios)[number]) =>
        simulate({ provider, scenario });
      const ok = sample("success").payload;
      expect("type" in ok && ok.type === providers[provider]);
      expect(sample("webhook").uniqueEvents === 1);
      expect(
        sample("duplicate").events.length === 2 &&
          sample("duplicate").uniqueEvents === 1,
      );
      expect(sample("rate_limit").retryAfterSeconds === 60);
      expect(sample("timeout").outcome === "reconcile");
      expect(sample("pending").simulatedStatus === 202);
      expect(sample("error").outcome === "backoff");
      expect(sample("malformed").outcome === "reject");
    }
  }
  return { source: "fixture", suite, assertions };
}
