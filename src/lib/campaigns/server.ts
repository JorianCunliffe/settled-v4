import { randomUUID, timingSafeEqual } from "node:crypto";
import { hash, transaction } from "../integrations/state";
import {
  demoSellerId,
  sessionCookieName,
  verifySessionToken,
} from "../session";
import { portalNotes } from "./portal-feedback";
import { upgradeDemoSales } from "./commission";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  check,
  communicate,
  Invalid,
  mutate,
  tick,
  view,
  type Actor,
  type Input,
} from "./engine";
import {
  emptyBook,
  roles,
  status,
  type Book,
  type Mail,
  type Role,
} from "./model";
import { prompt, validateAI } from "./extract";

const LIVE = hash("campaigns:managed:v1");
const exampleId =
  process.env.VERCEL_ENV === "production"
    ? "833fccc1-1293-4b5e-ba88-e028ca50f654"
    : "";
const exampleKey = (id: string) => hash("campaigns:example:" + id);
let example: Promise<Book> | undefined;
function getExample() {
  // Cache the immutable, reviewed snapshot only. All subsequent edits use session-specific copies.
  return (example ??= transaction(exampleKey(exampleId), (w) => {
    check(w.campaigns, "Demo currently unavailable.", 503);
    return w.campaigns;
  }).catch((e) => {
    example = undefined;
    throw e;
  }));
}
const env = process.env;
const mailDomain = env.CAMPAIGN_MAIL_DOMAIN || "mail.settled360.com";
const relayEnabled = () =>
  !!(
    env.CAMPAIGN_MAIL_URL?.startsWith("https://") &&
    env.CAMPAIGN_MAIL_TOKEN &&
    env.CAMPAIGN_INBOUND_SECRET &&
    env.CAMPAIGN_MAIL_DOMAIN &&
    env.CRON_SECRET
  );
const aiEnabled = () =>
  !!(env.CAMPAIGN_AI_URL?.startsWith("https://") && env.CAMPAIGN_AI_TOKEN);
export function guard(req: Request, key?: string) {
  const token = req.headers.get("authorization") || "";
  check(
    key &&
      key.length >= 24 &&
      timingSafeEqual(
        Buffer.from(hash(token)),
        Buffer.from(hash("Bearer " + key)),
      ),
    "Access denied.",
    401,
  );
}
export async function input(req: Request) {
  check(
    req.headers.get("content-type")?.startsWith("application/json"),
    "Expected JSON.",
    415,
  );
  const raw = await req.text();
  check(raw.length < 12000, "Payload too large.", 413);
  const data = JSON.parse(raw);
  check(
    data && typeof data === "object" && !Array.isArray(data),
    "Invalid data.",
  );
  return data as Input;
}
export async function respond(fn: () => Promise<unknown>) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    return NextResponse.json(await fn(), { headers });
  } catch (e) {
    const error =
      e instanceof Invalid
        ? e
        : e instanceof RangeError || e instanceof SyntaxError
          ? new Invalid("Check the supplied dates and form fields.")
          : new Invalid("Could not update the dashboard. Please refresh.", 500);
    if (error.status === 500)
      console.error(
        "Campaign service error",
        e instanceof Error ? e.name : "unknown",
      );
    return NextResponse.json(
      { message: error.message },
      { status: error.status, headers },
    );
  }
}
export async function dashboard(req: Request, write: boolean) {
  const token = cookies().get(sessionCookieName)?.value;
  const user = token && (await verifySessionToken(token));
  check(user, "Sign in first.", 401);
  const demo = user.id === demoSellerId;
  check(demo || env.AUTH_SECRET, "Account authentication is required.", 403);
  const key = demo ? hash("campaigns:private:" + token) : LIVE;
  const q = new URL(req.url).searchParams;
  const inputData = write ? await input(req) : null;
  const relay = !demo && relayEnabled();
  const ai = !demo && aiEnabled();
  const ownerMap: Record<string, string> = !demo
    ? JSON.parse(env.CAMPAIGN_OWNERS || "{}")
    : {};
  const owner = Object.hasOwn(ownerMap, user.id) ? ownerMap[user.id] : "";
  const requested = q.get("view") || "admin";
  const scenario =
    demo && (requested === "photography" || requested === "negotiation");
  const role: Role = scenario
    ? "seller"
    : demo && Object.hasOwn(roles, requested)
      ? (requested as Role)
      : owner
        ? "owner"
        : user.role;
  const scope = demo ? q.get("scope") || "" : owner || user.id;
  const actor: Actor = { demo, id: user.id, role, scope };
  // Only the configured, read-only showcase can initialise a private workspace.
  const initial = demo && exampleId ? await getExample() : undefined;
  const inbox = role === "admin" ? await portalNotes(token!, demo) : undefined;
  let snapshot: Book | undefined;
  const result = await transaction(key, (w) => {
    if (initial && !w.campaigns?.version)
      w.campaigns = structuredClone(initial);
    const b = (w.campaigns ??= emptyBook());
    if (demo) upgradeDemoSales(b.sales);
    if (scenario)
      actor.scope =
        b.sales.find(
          (s) =>
            status(s) ===
            (requested === "photography" ? "Photography" : "Negotiating"),
        )?.id || "";
    if (demo && !actor.scope)
      actor.scope =
        (role === "seller"
          ? [...b.sales].sort((a, b) => Number(!!a.sold) - Number(!!b.sold))
          : role === "agent"
            ? b.agents
            : b.groups)[0]?.id || "";
    if (inputData?.kind === "freeze") {
      check(
        demo &&
          role === "admin" &&
          !exampleId &&
          inputData.version === String(b.version) &&
          b.sales.length,
        "Only populated demo workspaces can be saved.",
        403,
      );
      snapshot = structuredClone(b);
      // The reusable demonstration must never carry a seller's private messages.
      for (const record of Object.values(snapshot.sellerFeedback || {}))
        record.notes = [];
    } else if (inputData) {
      const created = mutate(
        b,
        actor,
        inputData,
        relay,
        demo ? "demo.settled360.invalid" : mailDomain,
      );
      if (created && role === "seller" && demo) actor.scope = created;
    }
    if (!demo) {
      const now = new Date().toISOString();
      for (const s of b.sales) tick(s, now, relay);
    }
    return {
      ...view(b, actor, relay, ai),
      portalNotes: inbox,
      canFreeze: demo && !exampleId,
    };
  });
  if (snapshot) {
    const key = randomUUID();
    await transaction(exampleKey(key), (w) => {
      w.campaigns = snapshot;
    });
    result.snapshot = key;
  }
  if (write && (relay || ai)) await dispatch(4);
  return result;
}
async function send(url: string, secret: string, payload: unknown, id: string) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + secret,
      "Content-Type": "application/json",
      "Idempotency-Key": id,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(4500),
    redirect: "error",
    cache: "no-store",
  });
  if (!res.ok) throw Error("Delivery failed");
  return res;
}
// The gateway must deduplicate by message ID. Commit the outbox before any network I/O.
export async function dispatch(limit: number) {
  if (!relayEnabled() && !aiEnabled()) return;
  const batch = await transaction(LIVE, (w) => {
    const b = w.campaigns || emptyBook();
    return b.sales
      .flatMap((s) =>
        s.mail
          .filter(
            (m) =>
              (relayEnabled() &&
                ["Queued", "Retry"].includes(m.delivery) &&
                (m.attempts || 0) < 8) ||
              (aiEnabled() &&
                m.from !== "system" &&
                m.facts.source !== "AI" &&
                (m.aiAttempts || 0) < 4),
          )
          .map((m) => ({
            m: structuredClone(m),
            id: s.id,
            from: s.aliases[m.to === "agent" ? "seller" : "agent"],
            to:
              m.to === "agent"
                ? b.agents.find((a) => a.id === s.agent)!.email
                : s.contact,
          })),
      )
      .slice(0, limit);
  });
  await Promise.all(
    batch.map(async ({ m, id, from, to }) => {
      const patch: Partial<Mail> = {};
      if (
        relayEnabled() &&
        ["Queued", "Retry"].includes(m.delivery) &&
        (m.attempts || 0) < 8
      ) {
        patch.attempts = (m.attempts || 0) + 1;
        try {
          await send(
            env.CAMPAIGN_MAIL_URL!,
            env.CAMPAIGN_MAIL_TOKEN!,
            {
              from: m.from === "system" ? "campaign@" + mailDomain : from,
              replyTo: from,
              to,
              subject: m.subject,
              text: m.body,
              messageId: m.id,
            },
            m.id,
          );
          patch.delivery = "Relayed";
        } catch {
          patch.delivery = "Retry";
        }
      }
      if (
        aiEnabled() &&
        m.from !== "system" &&
        m.facts.source !== "AI" &&
        (m.aiAttempts || 0) < 4
      ) {
        patch.aiAttempts = (m.aiAttempts || 0) + 1;
        try {
          const r = await send(
            env.CAMPAIGN_AI_URL!,
            env.CAMPAIGN_AI_TOKEN!,
            {
              instructions: prompt(m.stage, m.from),
              input: { subject: m.subject, body: m.body },
            },
            m.id + "-extract",
          );
          patch.facts = validateAI(m, await r.json());
        } catch {
          /* Keep labelled local extraction when a provider is unavailable. */
        }
      }
      await transaction(LIVE, (w) => {
        const saved = w.campaigns?.sales
          .find((s) => s.id === id)
          ?.mail.find((x) => x.id === m.id);
        if (!saved) return;
        if (saved.delivery === "Relayed") delete patch.delivery;
        Object.assign(saved, patch);
      });
    }),
  );
}
export async function inbound(req: Request) {
  guard(req, env.CAMPAIGN_INBOUND_SECRET);
  check(relayEnabled(), "Relay disabled.", 503);
  const data = await input(req);
  const { to, from, subject, text, messageId } = data;
  check(
    data.authenticated === true &&
      typeof from === "string" &&
      typeof to === "string" &&
      typeof messageId === "string" &&
      messageId.length > 0 &&
      messageId.length < 300 &&
      typeof subject === "string" &&
      subject.length <= 150 &&
      typeof text === "string" &&
      text.trim() &&
      text.length <= 4000,
    "Expected a verified plain text envelope.",
  );
  const result = await transaction(LIVE, (w) => {
    const b = w.campaigns;
    const sale = b?.sales.find((s) =>
      Object.values(s.aliases).includes(to.toLowerCase()),
    );
    check(
      b && sale && !sale.direct && sale.contactApproved,
      "Unknown mailbox.",
      404,
    );
    const sender = to.toLowerCase() === sale.aliases.agent ? "seller" : "agent";
    const contact =
      sender === "seller"
        ? sale.contact
        : b.agents.find((a) => a.id === sale.agent)?.email;
    check(contact === from.toLowerCase(), "Sender mismatch.", 403);
    if (sale.mail.some((m) => m.remoteId === messageId))
      return { duplicate: true };
    const at = new Date().toISOString();
    tick(sale, at, true);
    communicate(sale, at, sender, subject || "Reply", text, true, messageId);
    b.version++;
    return { received: true };
  });
  await dispatch(4);
  return result;
}
export async function schedule(req: Request) {
  guard(req, env.CRON_SECRET);
  const at = new Date().toISOString();
  await transaction(LIVE, (w) => {
    for (const s of w.campaigns?.sales || []) tick(s, at, relayEnabled());
  });
  await dispatch(20);
  return { ok: true };
}

// Authenticated connector for cumulative per-channel metrics. Each upstream event has a stable ID.
export async function portal(req: Request) {
  guard(req, env.CAMPAIGN_METRICS_SECRET);
  const p = await input(req);
  const { id, channel, feedId, observed } = p;
  check(
    typeof feedId === "string" &&
      feedId.trim() &&
      feedId.length <= 120 &&
      typeof observed === "string" &&
      Number.isFinite(Date.parse(observed)) &&
      new Date(observed).toISOString() === observed &&
      Date.parse(observed) <= Date.now(),
    "Expected a source event ID and UTC observation time.",
  );
  return transaction(LIVE, (w) => {
    const b = w.campaigns;
    const sale = b?.sales.find((s) => s.id === id);
    check(b && sale, "Unknown campaign.", 404);
    const previous = sale.stats.filter((x) => x.channel === channel);
    if (previous.some((x) => x.feedId === feedId)) return { duplicate: true };
    const latest = previous[previous.length - 1];
    check(
      !latest || (latest.observed || latest.at) < observed,
      "An equal or newer channel total is already on file.",
      409,
    );
    const actor: Actor = {
      role: "coordinator",
      id: "portal",
      scope: "",
      demo: false,
    };
    mutate(
      b,
      actor,
      { ...p, kind: "stats", version: String(b.version) },
      relayEnabled(),
      mailDomain,
    );
    Object.assign(sale.stats[sale.stats.length - 1], { observed, feedId });
    sale.history[sale.history.length - 1].action += " · portal feed";
    return { received: true };
  });
}
