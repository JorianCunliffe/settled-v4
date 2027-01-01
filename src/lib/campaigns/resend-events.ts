import { createHmac, timingSafeEqual } from "node:crypto";
import { receiveResend } from "../../../gateway/resend.mjs";

type Settings = {
  apiKey: string | ((to: string, from: string) => Promise<string>);
  secret: string;
  domain: string;
  fetchImpl?: typeof fetch;
};

const statuses = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.delivery_delayed": "delayed",
  "email.failed": "failed",
  "email.suppressed": "failed",
} as const;

// Authenticate the exact Svix bytes before parsing JSON or loading an API key.
// Retries inside the time window are deduplicated by Settled's receipt store.
export function verifyResend(
  raw: string,
  headers: Headers,
  secret: string,
): boolean {
  const id = headers.get("svix-id") || "";
  const stamp = headers.get("svix-timestamp") || "";
  const signatures = headers.get("svix-signature") || "";
  if (
    typeof raw !== "string" ||
    !raw ||
    Buffer.byteLength(raw) > 1024 * 1024 ||
    !/^[a-zA-Z0-9_-]{1,240}$/.test(id) ||
    !/^\d{10}$/.test(stamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(stamp)) > 300 ||
    !signatures ||
    signatures.length > 4096 ||
    typeof secret !== "string" ||
    !/^whsec_[A-Za-z0-9+/]{22,512}={0,2}$/.test(secret)
  )
    return false;
  const encoded = secret.slice(6);
  const key = Buffer.from(encoded, "base64");
  // Buffer.from() also accepts partial and noncanonical base64.
  if (
    encoded !== key.toString("base64") &&
    encoded !== key.toString("base64").replace(/=+$/, "")
  )
    return false;
  const signature = createHmac("sha256", key)
    .update(id + "." + stamp + "." + raw)
    .digest("base64");
  const expected = Buffer.from("v1," + signature, "ascii");
  let verified = false;
  for (const candidate of signatures.split(/\s+/)) {
    const bytes = Buffer.from(candidate);
    if (bytes.length === expected.length && timingSafeEqual(bytes, expected))
      verified = true;
  }
  return verified;
}

// Shared Resend accounts can publish events from several domains. Only a
// single matching relay address is eligible. A name containing the domain
// does not establish which mailbox was used.
function relayAddress(value: unknown, domain: string) {
  if (
    typeof value !== "string" ||
    value.length > 512 ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    return false;
  const display = value.match(/^(?:"[^"<>@]*"|[^<>,;@"()]+)?\s*<([^<>]+)>$/);
  const address = (display ? display[1] : value).toLowerCase();
  return (
    /^(?:campaign|(?:agent|seller)\.[a-z0-9_-]+)@/.test(address) &&
    address.slice(address.indexOf("@") + 1) === domain
  );
}

export async function resendEvent(
  raw: string,
  headers: Headers,
  options: Settings,
) {
  if (!verifyResend(raw, headers, options.secret))
    throw new Error("Invalid Resend signature.");
  const event = JSON.parse(raw);
  const { domain } = options;
  if (
    typeof domain !== "string" ||
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(domain)
  )
    throw new Error("Invalid relay domain.");
  const data = event?.data;
  if (event?.type === "email.received") {
    if (
      !Array.isArray(data?.to) ||
      !data.to.some((a: unknown) => relayAddress(a, domain))
    )
      return null;
    const payload = await receiveResend(event, options);
    return payload ? { kind: "inbound" as const, payload } : null;
  }
  if (
    typeof event?.type !== "string" ||
    !Object.hasOwn(statuses, event.type) ||
    !relayAddress(data?.from, domain)
  )
    return null;
  const providerId = data.email_id;
  if (
    typeof providerId !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(providerId)
  )
    throw new Error("Invalid Resend email ID.");
  return {
    kind: "delivery" as const,
    payload: {
      eventId: headers.get("svix-id")!,
      providerId,
      status: statuses[event.type as keyof typeof statuses],
    },
  };
}
