import { usesResend, liveDomain, pilotSale } from "./mail-settings";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Campaign, Party, Book } from "./model";
import { check, type Actor, type Input } from "./engine";
import { resetBridge } from "./bridge";

export const parties: Party[] = ["seller", "agent"];
export function aliases(domain: string) {
  return {
    seller: "seller." + randomUUID() + "@" + domain,
    agent: "agent." + randomUUID() + "@" + domain,
  };
}
export function endpoint(b: Book, s: Campaign, p: Party) {
  return p === "seller"
    ? s.contact
    : b.agents.find((a) => a.id === s.agent)?.email;
}
export function eligible(s: Campaign) {
  return (
    !!s.agent &&
    !s.direct &&
    !s.sold?.closed &&
    s.journey.appointedAgentId === s.agent &&
    !["intake", "agent_matching"].includes(s.journey.currentState)
  );
}
function binding(b: Book, s: Campaign, p: Party) {
  return JSON.stringify([
    s.id,
    s.agent,
    s.sellerId,
    b.agents.find((a) => a.id === s.agent)?.userId,
    p,
    endpoint(b, s, p),
    s.aliases[p],
    usesResend() ? "notice-resend-review-2" : "notice-1",
  ]);
}
export function validIdentity(b: Book, s: Campaign, p: Party) {
  const c = s.relayAuth?.[p];
  return !!c && c.binding === binding(b, s, p) && !!s.relayConsent?.[p];
}
export function active(b: Book, s: Campaign) {
  return (
    eligible(s) &&
    pilotSale(s.id) &&
    !s.relayDisabled &&
    !!s.contactApproved &&
    parties.every(
      (p) =>
        s.relayVerified?.[p] &&
        s.relayAuth?.[p]?.verifiedAt &&
        validIdentity(b, s, p) &&
        s.aliases[p].split("@")[1] === liveDomain(),
    )
  );
}
export function revoke(s: Campaign) {
  s.contactApproved = false;
  s.relayDisabled = true;
  delete s.relayAuth;
  delete s.relayVerified;
  delete s.relayConsent;
  delete s.prepMandate;
  resetBridge(s);
  for (const m of s.mail)
    if (m.delivery === "Queued" || m.delivery === "Retry")
      m.delivery = "Cancelled";
}
export const ttl = 10 * 60_000;
export function codeFor(nonce: string) {
  const n = createHmac(
    "sha256",
    usesResend()
      ? process.env.SETTLED_MAIL_SECRET!
      : process.env.CAMPAIGN_INBOUND_SECRET!,
  )
    .update("inbox-verification:" + nonce)
    .digest()
    .readUInt32BE(0);
  return String(n % 1_000_000).padStart(6, "0");
}
// No code or code digest is included in the dashboard response. Counts persist even on wrong codes.
export function identityChange(
  b: Book,
  s: Campaign,
  a: Actor,
  p: Input,
  relay: boolean,
  at: string,
  domain: string,
) {
  check(
    !a.demo &&
      !s.direct &&
      (a.role === "seller" ||
        a.role === "agent" ||
        (p.kind === "disableRelay" &&
          ["admin", "coordinator"].includes(a.role))),
    "Only active participants can verify their inbox.",
    403,
  );
  const log = (action: string) => s.history.push({ at, actor: a.role, action });
  if (p.kind === "disableRelay") {
    revoke(s);
    log("Email forwarding suspended. Both inboxes must verify again.");
    return;
  }
  const party = a.role as Party;
  const to = endpoint(b, s, party);
  check(
    relay &&
      eligible(s) &&
      pilotSale(s.id) &&
      to &&
      to !== endpoint(b, s, party === "seller" ? "agent" : "seller") &&
      !to.endsWith("@" + domain),
    "Check both contacts and the agent appointment first.",
    409,
  );
  if (p.kind === "requestVerification") {
    // Keep throttling across revocation and alias rotation.
    const recentCodes = (b.relayRequests || []).filter(
      (x) => x.at > Date.now() - 3600000,
    );
    const forRecipient = recentCodes.filter(
      (x) => x.recipient === to || x.user === a.id,
    );
    check(
      forRecipient.length < 6 &&
        !forRecipient.some((x) => x.at > Date.now() - 60000),
      "Wait before asking for another code.",
      429,
    );
    b.relayRequests = [
      ...recentCodes,
      { at: Date.now(), recipient: to, user: a.id },
    ];
    check(
      !s.relayVerified?.[party] || !validIdentity(b, s, party),
      "This inbox is already verified.",
      409,
    );
    if (
      !s.relayAuth ||
      parties.some((k) => s.relayAuth?.[k] && !validIdentity(b, s, k)) ||
      s.relayDisabled
    ) {
      revoke(s);
      s.aliases = aliases(domain);
      s.relayDisabled = false;
    }
    (s.relayConsent ??= {})[party] = true;
    (s.relayAuth ??= {})[party] = {
      nonce: randomUUID(),
      binding: binding(b, s, party),
      issued: Date.now(),
      tries: 0,
      consentAt: at,
    };
    log(
      "Agreed to email capture and analysis (v1) and requested inbox verification.",
    );
    return;
  }
  const c = s.relayAuth?.[party];
  check(
    c &&
      !c.verifiedAt &&
      validIdentity(b, s, party) &&
      Date.now() - c.issued < ttl &&
      c.tries < 5,
    "Request a new verification code.",
    409,
  );
  c.tries++;
  if (
    typeof p.code !== "string" ||
    !/^\d{6}$/.test(p.code) ||
    !timingSafeEqual(Buffer.from(p.code), Buffer.from(codeFor(c.nonce)))
  ) {
    log("Inbox verification failed. Check the code.");
    return "Incorrect code. Check your inbox and try again.";
  }
  c.verifiedAt = at;
  (s.relayVerified ??= {})[party] = true;
  s.contactApproved = parties.every(
    (k) => validIdentity(b, s, k) && !!s.relayVerified?.[k],
  );
  log(
    s.contactApproved
      ? "Both inboxes verified. Email forwarding enabled."
      : "Verified inbox. Waiting on the other participant.",
  );
}
