import { createHmac, timingSafeEqual } from "node:crypto";
import { campaignTx, LIVE, readUploads, type Upload } from "./storage";
import {
  check,
  communicate,
  automationMode,
  tick,
  outstanding,
} from "./engine";
import {
  active,
  codeFor,
  endpoint,
  parties,
  revoke,
  ttl,
  validIdentity,
} from "./identity";
import { prompt, validateAI } from "./extract";
import { newText } from "./bridge";
import type { Campaign, Mail, Party } from "./model";
import { getJourneyPersistenceMode } from "../seller-journey-db";

const env = process.env;
export const relayEnabled = () =>
  !!(
    env.CAMPAIGN_MAIL_URL?.startsWith("https://") &&
    env.CAMPAIGN_MAIL_TOKEN &&
    env.CAMPAIGN_MAIL_TOKEN.length >= 32 &&
    env.CAMPAIGN_INBOUND_SECRET &&
    env.CAMPAIGN_INBOUND_SECRET.length >= 32 &&
    env.CAMPAIGN_MAIL_DOMAIN &&
    env.CRON_SECRET &&
    env.CRON_SECRET.length >= 24 &&
    env.AUTH_SECRET &&
    getJourneyPersistenceMode() === "database" &&
    env.VERCEL_ENV !== "preview"
  );
export const aiEnabled = () =>
  !!(
    env.CAMPAIGN_BRIDGE_MODE !== "off" &&
    env.CAMPAIGN_AI_URL?.startsWith("https://") &&
    env.CAMPAIGN_AI_TOKEN
  );
async function send(payload: unknown, id: string, ai = false, timeout = 13000) {
  const url = ai ? env.CAMPAIGN_AI_URL : env.CAMPAIGN_MAIL_URL;
  const secret = ai ? env.CAMPAIGN_AI_TOKEN : env.CAMPAIGN_MAIL_TOKEN;
  const res = await fetch(url!, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + secret,
      "Content-Type": "application/json",
      "Idempotency-Key": id,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeout),
    redirect: "error",
    cache: "no-store",
  });
  if (!res.ok) throw Error("Gateway request failed");
  return res.json();
}
export async function scanUploads(files: Upload[]) {
  let ok = false;
  try {
    ok =
      (
        await send(
          {
            scanOnly: true,
            files: files.map(({ file, data }) => ({
              name: file.name,
              type: file.type,
              data,
            })),
          },
          files[0].file.id,
          false,
          18000,
        )
      ).clean === true;
  } catch {}
  check(ok, "Scan incomplete. Check the attachment and retry shortly.", 503);
}
// The opposite mailbox has its own copy of every message. Use the ID the
// intended recipient actually saw, never a subject or model-based match.
export function threadHeaders(s: Campaign, m: Mail) {
  let id = m.parentId;
  const references: string[] = [];
  for (let i = s.mail.length - 1; id && i >= 0 && references.length < 12; i--) {
    const a = s.mail[i];
    if (a.id !== id) continue;
    const header =
      a.from === m.to
        ? a.remoteId
        : a.to === m.to
          ? a.transport?.rfcId
          : undefined;
    if (!header) break;
    references.unshift(header);
    id = a.parentId;
  }
  return { references, inReplyTo: references.at(-1) };
}
type Job = {
  sale: string;
  id: string;
  kind: "verify" | "mail" | "ai";
  party?: Party;
  lease: number;
};
const due = (m: Mail, now: number) =>
  !!m.transport &&
  ["Queued", "Retry"].includes(m.delivery) &&
  (m.attempts || 0) < 8 &&
  (m.transport.leaseUntil || 0) <= now &&
  (m.transport.retryAt || 0) <= now;
const validId = (id: unknown): id is string =>
  typeof id === "string" && /^<[^<>\s@]{1,240}@[^<>\s@]{1,240}>$/.test(id);
export async function dispatch(limit: number) {
  if (!relayEnabled()) return;
  const jobs = await campaignTx(LIVE, (w) => {
    const b = w.campaigns;
    const claimed: Job[] = [];
    if (!b) return claimed;
    const now = Date.now(),
      lease = now + 60000;
    for (const s of b.sales)
      for (const party of parties) {
        const c = s.relayAuth?.[party];
        if (
          c &&
          !c.verifiedAt &&
          !c.sent &&
          c.issued + ttl > now &&
          validIdentity(b, s, party) &&
          (c.lease || 0) < now &&
          claimed.length < limit
        ) {
          c.lease = lease;
          claimed.push({
            sale: s.id,
            id: c.nonce,
            kind: "verify",
            party,
            lease,
          });
        }
      }
    for (const s of b.sales)
      if (active(b, s)) {
        for (const m of s.mail) {
          if (claimed.length >= limit) break;
          if (!due(m, now) || !m.transport) continue;
          if (
            (m.transport.reminder &&
              !outstanding(s, new Date(now).toISOString()).some(
                (r) => r.key === m.transport?.reminder,
              )) ||
            m.transport.revision !== s.aliases[m.to]
          ) {
            m.delivery = "Cancelled";
            continue;
          }
          m.transport.leaseUntil = lease;
          m.attempts = (m.attempts || 0) + 1;
          claimed.push({ sale: s.id, id: m.id, lease, kind: "mail" });
        }
      }
    // A separate quota ensures that mail cannot be held up by inference.
    if (aiEnabled())
      for (const s of b.sales)
        if (active(b, s)) {
          for (const m of s.mail)
            if (
              m.transport?.analyse &&
              m.facts.source !== "AI" &&
              (m.aiAttempts || 0) < 4 &&
              m.transport.revision === s.aliases[m.to] &&
              (m.transport.aiLease || 0) < now &&
              claimed.length < limit + 2
            ) {
              m.transport.aiLease = lease;
              m.aiAttempts = (m.aiAttempts || 0) + 1;
              claimed.push({ sale: s.id, id: m.id, lease, kind: "ai" });
            }
        }
    return claimed;
  });
  // No external IO under a database lock. Claims expire after a worker crash.
  await Promise.all(jobs.map(runJob));
}
async function runJob(job: Job) {
  const { kind, party, id, lease, sale } = job;
  let result:
    | { messageId?: string; providerId?: string; facts?: Mail["facts"] }
    | undefined;
  try {
    const work = await campaignTx(LIVE, async (w, blobs) => {
      const b = w.campaigns,
        s = b?.sales.find((x) => x.id === sale);
      if (!s || !b || !relayEnabled()) return;
      if (party) {
        const c = s.relayAuth?.[party];
        if (
          !c ||
          c.lease !== lease ||
          c.nonce !== id ||
          c.verifiedAt ||
          s.relayDisabled ||
          !validIdentity(b, s, party) ||
          s.sold?.closed
        )
          return;
        const from = "campaign@" + env.CAMPAIGN_MAIL_DOMAIN;
        return {
          payload: {
            messageId: id,
            from,
            replyTo: from,
            to: endpoint(b, s, party),
            subject: "Verify your Settled inbox",
            text:
              "Your Settled verification code is " +
              codeFor(id) +
              ". It expires in 10 minutes. Do not share it. If you did not request it, ignore this email.",
          },
        };
      }
      const m = s.mail.find((x) => x.id === id);
      if (
        !m?.transport ||
        !active(b, s) ||
        m.transport.revision !== s.aliases[m.to]
      )
        return;
      if (
        m.transport.reminder &&
        (automationMode(s) !== "auto" ||
          !outstanding(s, new Date().toISOString()).some(
            (x) => x.key === m.transport?.reminder,
          ))
      )
        return;
      if (kind === "ai") {
        if (!aiEnabled() || m.transport.aiLease !== lease) return;
        const clean = { ...m, body: newText(m.body).slice(0, 16000) };
        if (
          !clean.body ||
          /\b(bsb|bank details|account number|passport|password|activation code)\b/i.test(
            clean.body,
          )
        )
          return;
        return {
          clean,
          payload: {
            instructions: prompt(m.stage, m.from),
            input: { subject: m.subject, body: clean.body },
          },
        };
      }
      if (
        m.transport.leaseUntil !== lease ||
        !["Queued", "Retry"].includes(m.delivery)
      )
        return;
      const replyTo = s.aliases[m.to === "seller" ? "agent" : "seller"];
      const name =
        m.from === "seller"
          ? s.journey.sellerName
          : b.agents.find((x) => x.id === s.agent)?.name;
      const displayName =
        m.from === "system"
          ? "Settled"
          : (name || m.from).replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 100) +
            " via Settled";
      const files = await Promise.all(
        (m.files || []).map(async (f) => ({
          name: f.name,
          type: f.type,
          data: await blobs.get(s, f),
        })),
      );
      return {
        payload: {
          messageId: id,
          from:
            m.from === "system"
              ? "campaign@" + env.CAMPAIGN_MAIL_DOMAIN
              : replyTo,
          displayName,
          replyTo,
          subject: m.subject,
          to: endpoint(b, s, m.to),
          text:
            m.body +
            "\n\n-- \nSettled records this exchange for your sale. Manage email forwarding in the property mailbox.",
          ...threadHeaders(s, m),
          files,
        },
      };
    });
    if (!work) return;
    const response = await send(
      work.payload,
      kind === "ai" ? id + "-extract" : id,
      kind === "ai",
      kind === "ai" ? 5000 : 13000,
    );
    if (kind === "ai" && work.clean)
      result = { facts: validateAI(work.clean, response) };
    else if (
      validId(response.messageId) &&
      typeof response.providerId === "string" &&
      response.providerId.length > 0
    )
      result = {
        messageId: response.messageId,
        providerId: response.providerId,
      };
  } catch {
    /* A retry uses the same provider idempotency key. */
  }
  await campaignTx(LIVE, (w) => {
    const s = w.campaigns?.sales.find((x) => x.id === sale);
    if (!s) return;
    if (party) {
      const c = s.relayAuth?.[party];
      if (c && c.nonce === id && c.lease === lease) {
        c.sent = !!result;
        c.providerId = result?.providerId;
      }
      return;
    }
    const m = s.mail.find((x) => x.id === id);
    if (!m?.transport) return;
    if (kind === "ai") {
      if (
        m.transport.aiLease === lease &&
        result?.facts &&
        active(w.campaigns!, s)
      )
        m.facts = result.facts;
      return;
    }
    if (m.transport.leaseUntil !== lease || m.delivery === "Cancelled") return;
    delete m.transport.leaseUntil;
    if (result?.messageId) {
      m.transport.rfcId = result.messageId;
      m.transport.providerId = result.providerId;
      m.delivery = "Relayed";
    } else {
      m.transport.retryAt =
        Date.now() + Math.min(3600, 30 * 2 ** (m.attempts || 1)) * 1000;
      m.delivery = (m.attempts || 0) >= 8 ? "Failed" : "Retry";
    }
  });
}
async function signedRequest(req: Request) {
  check(relayEnabled(), "Relay disabled.", 503);
  const stamp = req.headers.get("x-settled-timestamp") || "",
    sig = req.headers.get("x-settled-signature") || "";
  check(
    /^\d{10}$/.test(stamp) &&
      Math.abs(+stamp * 1000 - Date.now()) <= 300000 &&
      /^[a-f0-9]{64}$/.test(sig),
    "Invalid signature.",
    401,
  );
  const raw = await req.text();
  check(Buffer.byteLength(raw) < 4 * 1024 * 1024, "Receipt too large.", 413);
  const expected = createHmac("sha256", env.CAMPAIGN_INBOUND_SECRET!)
    .update(stamp + "." + raw)
    .digest();
  check(
    timingSafeEqual(expected, Buffer.from(sig, "hex")),
    "Invalid signature.",
    401,
  );
  const d = JSON.parse(raw);
  check(
    d &&
      typeof d.eventId === "string" &&
      d.eventId.length > 0 &&
      d.eventId.length < 300,
    "Missing event ID.",
  );
  return d;
}
export async function inbound(req: Request) {
  const d = await signedRequest(req);
  const { subject, text, messageId, inReplyTo, eventId } = d;
  check(
    d.authenticated === true &&
      typeof d.to === "string" &&
      typeof d.from === "string" &&
      validId(messageId) &&
      (!inReplyTo || validId(inReplyTo)) &&
      typeof subject === "string" &&
      subject.length <= 150 &&
      !/[\x00-\x1f\x7f]/.test(subject) &&
      typeof text === "string" &&
      text.trim() &&
      !text.includes("\0") &&
      Buffer.byteLength(text) <= 65536 &&
      !d.automatic &&
      !d.cc &&
      !d.bcc &&
      !d.loop &&
      !d.autoSubmitted,
    "Invalid receipt.",
  );
  const references = d.references || [];
  check(
    Array.isArray(references) &&
      references.length <= 12 &&
      references.every(validId),
    "Invalid reply chain.",
  );
  const to = d.to.toLowerCase(),
    from = d.from.toLowerCase(),
    uploads = readUploads(d.files);
  const result = await campaignTx(LIVE, async (w, files) => {
    const b = w.campaigns;
    const matched = b?.sales.filter((s) =>
      Object.values(s.aliases).includes(to),
    );
    const s = matched?.length === 1 ? matched[0] : undefined;
    check(b && s && active(b, s), "Inactive mailbox.", 403);
    const sender = to === s.aliases.agent ? "seller" : "agent";
    check(endpoint(b, s, sender) === from, "Sender mismatch.", 403);
    const known = new Set([...references, inReplyTo].filter(Boolean));
    for (const other of b.sales) {
      for (const item of other.mail) {
        const local = item.remoteId,
          relayed = item.transport?.rfcId;
        if (
          item.transport?.inbound === eventId ||
          local === messageId ||
          relayed === messageId
        ) {
          check(
            other === s &&
              item.from === sender &&
              local === messageId &&
              item.body === text &&
              item.subject === (subject || "Reply"),
            "Conflicting receipt.",
            409,
          );
          return { duplicate: true };
        }
        if (
          other !== s &&
          ((local && known.has(local)) || (relayed && known.has(relayed)))
        )
          check(false, "Conflicting sale reference.", 409);
      }
    }
    // Only the ID presented to the author of this reply can establish its parent.
    const parent = inReplyTo
      ? s.mail.find(
          (x) =>
            (x.to === sender && x.transport?.rfcId === inReplyTo) ||
            (x.from === sender && x.remoteId === inReplyTo),
        )
      : undefined;
    const at = new Date().toISOString();
    tick(s, at, true);
    const mode =
      (inReplyTo || references.length) && !parent
        ? undefined
        : automationMode(s);
    const m = communicate(
      s,
      at,
      sender,
      subject || "Reply",
      text,
      true,
      messageId,
      { parentId: parent?.id, files: uploads.map((u) => u.file), mode },
    );
    Object.assign(m.transport!, {
      inbound: eventId,
      originalKey:
        typeof d.originalKey === "string" ? d.originalKey : undefined,
      referenceIds: references,
    });
    await files.put(s, uploads);
    b.version++;
    return { received: true };
  });
  // Durable work is committed. A failure here can be recovered by the scheduled worker.
  if (result.received)
    await dispatch(4).catch(() => console.warn("Mail work queued for retry"));
  return result;
}
const deliveryStates: Record<string, Mail["delivery"]> = {
  delivered: "Delivered",
  bounced: "Bounced",
  complained: "Complaint",
  delayed: "Delayed",
  failed: "Failed",
};
export async function delivery(req: Request) {
  const d = await signedRequest(req);
  check(
    typeof d.providerId === "string" &&
      d.providerId &&
      Object.hasOwn(deliveryStates, d.status),
    "Unknown delivery.",
  );
  const status = deliveryStates[d.status];
  return campaignTx(LIVE, (w) => {
    for (const s of w.campaigns?.sales || []) {
      if (parties.some((p) => s.relayAuth?.[p]?.providerId === d.providerId)) {
        if (["Bounced", "Complaint", "Failed"].includes(status)) revoke(s);
        return { received: true };
      }
      const m = s.mail.find((x) => x.transport?.providerId === d.providerId);
      if (!m?.transport) continue;
      if (
        m.transport.receipt === d.eventId ||
        m.delivery === status ||
        ["Bounced", "Complaint", "Failed"].includes(m.delivery) ||
        (m.delivery === "Delivered" && status === "Delayed")
      )
        return { duplicate: true };
      m.transport.receipt = d.eventId;
      m.transport.statusAt = new Date().toISOString();
      m.delivery = status;
      if (["Bounced", "Complaint", "Failed"].includes(status)) {
        if (s.aliases[m.to] === m.transport.revision) revoke(s);
        s.history.push({
          at: m.transport.statusAt,
          actor: "admin",
          action:
            "Email delivery failed. Check the recipient and re-verify the route.",
        });
      }
      return { received: true };
    }
    // Delivery can beat the synchronous SES response. Let the queue retry.
    check(false, "Awaiting provider receipt.", 409);
  });
}
