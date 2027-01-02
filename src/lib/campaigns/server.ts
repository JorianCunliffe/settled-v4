import { usesResend, liveDomain } from "./mail-settings";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { hash, transaction } from "../integrations/state";
import {
  demoSellerId,
  sessionCookieName,
  verifySessionToken,
} from "../server-session";
import { portalNotes } from "./portal-feedback";
import { upgradeDemoSales } from "./commission";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  check,
  visible,
  remind,
  Invalid,
  mutate,
  tick,
  view,
  type Actor,
  type Input,
} from "./engine";
import { emptyBook, roles, status, type Book, type Role } from "./model";
import { campaignTx, LIVE, readUploads } from "./storage";
import { active } from "./identity";
import { bridgeExample } from "./example";
import { dispatch, relayEnabled, aiEnabled, scanUploads } from "./transport";
export { inbound, delivery } from "./transport";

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
const mailDomain = liveDomain() || "mail.settled360.com";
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
  check(raw.length < 3000000, "Payload too large.", 413);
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
    const result = await fn();
    return result instanceof Response
      ? result
      : NextResponse.json(result, { headers });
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
  if (write && req.headers.get("origin"))
    check(
      new URL(req.headers.get("origin")!).host === req.headers.get("host"),
      "Wrong origin.",
      403,
    );
  const inputData = write ? await input(req) : null;
  const relay = !demo && relayEnabled();
  const ai = relay && aiEnabled();
  let uploads = readUploads(
    inputData?.kind === "mail" ? inputData.files : undefined,
  );
  let verificationError = "";
  const ownerMap: Record<string, string> = !demo
    ? JSON.parse(env.CAMPAIGN_OWNERS || "{}")
    : {};
  const owner = Object.hasOwn(ownerMap, user.id) ? ownerMap[user.id] : "";
  const requested = q.get("view") || "admin";
  const scenario =
    demo &&
    (requested === "photography" ||
      requested === "negotiation" ||
      requested === "bridge");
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
  if (uploads.length && !demo) {
    await campaignTx(key, (w) => {
      const b = w.campaigns;
      const s = b && visible(b, actor).find((x) => x.id === inputData?.id);
      check(
        relay &&
          s &&
          b &&
          active(b, s) &&
          (role === "agent" || role === "seller"),
        "Activate both verified inboxes before sharing files.",
        403,
      );
    });
    if (usesResend()) {
      const { reviewImages } = await import("./review-images");
      uploads = await reviewImages(uploads);
    } else await scanUploads(uploads);
  }
  const result = await campaignTx(key, async (w, files) => {
    if (initial && !w.campaigns?.version)
      w.campaigns = structuredClone(initial);
    const b = (w.campaigns ??= emptyBook());
    if (demo) upgradeDemoSales(b.sales);
    if (demo && requested === "bridge") actor.scope = bridgeExample(b);
    else if (scenario)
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
      const target = b.sales.find((x) => x.id === inputData.id);
      if (!demo && target && uploads.length)
        check(active(b, target), "Mailbox changed. Refresh.", 409);
      const created = mutate(
        b,
        actor,
        inputData,
        relay,
        demo ? "demo.settled360.invalid" : mailDomain,
        uploads.map((x) => x.file),
      );
      if (typeof created === "string" && role === "seller" && demo)
        actor.scope = created;
      else if (typeof created === "object") {
        verificationError = created.verificationError;
        b.version--;
      }
      if (uploads.length && target) await files.put(target, uploads);
    }
    if (!demo) {
      const now = new Date().toISOString();
      for (const s of b.sales) tick(s, now, relay);
    }
    return {
      ...view(b, actor, relay, ai),
      textOnly: !demo && usesResend(),
      portalNotes: inbox,
      canFreeze: demo && !exampleId,
    };
  });
  if (verificationError) throw new Invalid(verificationError, 400);
  if (snapshot) {
    const key = randomUUID();
    await transaction(exampleKey(key), (w) => {
      w.campaigns = snapshot;
    });
    result.snapshot = key;
  }
  if (write && relay)
    await dispatch(4).catch(() =>
      console.warn("Retry pending mail through the worker"),
    );
  return result;
}
export async function schedule(req: Request) {
  guard(req, env.CRON_SECRET);
  const at = new Date().toISOString();
  await campaignTx(LIVE, (w) => {
    for (const s of w.campaigns?.sales || []) {
      tick(s, at, relayEnabled());
      remind(w.campaigns!, s, at);
    }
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
  return campaignTx(LIVE, (w) => {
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
    // The authenticated feed can append stats only to the selected,
    // assigned campaign. Leave human visibility rules unchanged.
    check(sale.coordinatorId, "Assign a coordinator before syncing metrics.", 409);
    const actor: Actor = {
      role: "coordinator",
      id: sale.coordinatorId,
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

export async function attachment(req: Request) {
  const token = cookies().get(sessionCookieName)?.value;
  const u = token && (await verifySessionToken(token));
  check(u && token, "Sign in first.", 401);
  const demo = u.id === demoSellerId;
  check(demo || env.AUTH_SECRET, "Sign in first.", 401);
  const q = new URL(req.url).searchParams;
  const key = demo ? hash("campaigns:private:" + token) : LIVE;
  const id = q.get("sale"),
    file = q.get("file");
  return campaignTx(key, async (w, files) => {
    const b = w.campaigns;
    const actor: Actor = {
      role: u.role,
      id: u.id,
      demo,
      scope: demo ? id || "" : u.id,
    };
    check(
      demo || !Object.hasOwn(JSON.parse(env.CAMPAIGN_OWNERS || "{}"), u.id),
      "File unavailable.",
      404,
    );
    const s = b && visible(b, actor).find((x) => x.id === id);
    const f = s?.mail.flatMap((m) => m.files || []).find((x) => x.id === file);
    check(f && s, "File unavailable.", 404);
    const bytes = Buffer.from(await files.get(s, f), "base64");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": f.type,
        "Content-Disposition":
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(f.name).replace(/'/g, "%27"),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  });
}
