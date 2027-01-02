import { NextRequest, NextResponse } from "next/server";
import {
  demoSellerId,
  sessionCookieName,
  verifySessionToken,
  isDemoMode,
} from "@/lib/server-session";
import { getBearerToken, verifyAuthToken, findUserById } from "@/lib/auth";
import {
  canonical,
  hash,
  id,
  now,
  Problem,
  transaction,
  type Reply,
} from "@/lib/integrations/state";
import { input, route, missing } from "@/lib/integrations/engine";
import {
  dispatch,
  queue,
  sandboxOwner,
  validHook,
} from "@/lib/integrations/providers";
import { journeyId } from "@/lib/integrations/fixtures";
export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
function deny(): never {
  throw new Problem(401, "unauthenticated", "Sign in to continue.");
}
async function principal(req: NextRequest) {
  const cookie = req.cookies.get(sessionCookieName)?.value;
  const auth = req.headers.get("authorization");
  if (cookie && auth) deny();
  if (cookie) {
    const user = await verifySessionToken(cookie);
    if (!user || (!process.env.AUTH_SECRET && !isDemoMode())) deny();
    return hash(
      user.id === demoSellerId ? "demo:" + cookie : "session:" + user.id,
    );
  }
  if (!isDemoMode() && !process.env.JWT_SECRET && !process.env.AUTH_SECRET)
    deny();
  const user = verifyAuthToken(getBearerToken(auth));
  if (!user || !(await findUserById(user))) deny();
  return hash("legacy:" + user);
}
function json(raw: string) {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Problem(400, "invalid_input", "Expected valid JSON.");
  }
}
async function hook(req: NextRequest, path: string[], raw: string) {
  const [, provider, connection] = path;
  const owner = sandboxOwner();
  if (
    !owner ||
    !connection ||
    connection !== process.env.SETTLED_TEST_CONNECTION ||
    path.length !== 3 ||
    !["bronid", "docusign"].includes(provider)
  )
    missing();
  if (!validHook(provider, req.headers, raw)) deny();
  const body = json(raw);
  let remote: string, unique: string;
  if (provider === "bronid") {
    const event = input("BronIdDelivery", body);
    remote = event.trace;
    unique = String(event.deliveryId ?? hash(raw));
  } else {
    const event = input("DocusignDelivery", body);
    if (event.data.accountId !== process.env.DOCUSIGN_DEMO_ACCOUNT) deny();
    remote = event.data.envelopeId;
    unique = hash(event.event + remote + event.generatedDateTime);
  }
  await transaction(owner, (s) => {
    const token = hash(provider + ":" + unique);
    if (s.hooks.includes(token)) return;
    const binding = Object.entries(s.bindings).find(
      ([, v]) => v.provider === provider && v.remote === remote,
    );
    if (!binding) missing();
    const [key] = binding;
    if (
      provider === "bronid"
        ? s.checks.some((c) => c.id === key && c.status !== "closed")
        : s.signatures.some(
            (x) =>
              x.id === key &&
              !["completed", "voided", "declined"].includes(x.status),
          )
    )
      queue(
        s,
        key,
        provider === "bronid" ? "refreshCheck" : "refreshSignature",
      );
    s.hooks = [token, ...s.hooks.slice(0, 999)];
  });
  return NextResponse.json({ received: true }, { headers });
}
async function handler(
  req: NextRequest,
  { params: { path } }: { params: { path: string[] } },
) {
  try {
    const post = req.method === "POST";
    const url = new URL(req.url);
    const host = req.headers.get("host");
    if (host && host !== url.host && url.hostname === "localhost")
      url.host = host;
    if (post && Number(req.headers.get("content-length")) > 262144)
      throw new Problem(400, "invalid_input", "Payload too large.");
    const raw = post ? await req.text() : "";
    if (raw.length > 262144)
      throw new Problem(400, "invalid_input", "Payload too large.");
    if (path[0] === "hooks")
      return post ? await hook(req, path, raw) : missing();
    const owner = await principal(req);
    if (
      post &&
      req.cookies.has(sessionCookieName) &&
      (!req.headers.get("origin") ||
        req.headers.get("origin") !== url.origin ||
        req.headers.get("sec-fetch-site") === "cross-site")
    )
      throw new Problem(
        403,
        "forbidden",
        "Use the same origin for this action.",
      );
    const key = req.headers.get("idempotency-key") ?? "";
    if (post && !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(key))
      throw new Problem(400, "invalid_input", "Supply a UUID Idempotency-Key.");
    const body = raw ? json(raw) : null;
    if (!post && path[0] === "continue" && path.length === 2) {
      const destination = await transaction(owner, (s) => {
        const grant = s.grants[path[1]];
        if (!grant?.checkId || grant.until <= Date.now())
          throw new Problem(410, "expired", "Request a new verification link.");
        delete s.grants[path[1]];
        if (
          !s.checks.some(
            (c) => c.id === grant.checkId && c.status === "action_required",
          )
        )
          missing();
        return (
          s.bindings[grant.checkId]?.formUrl ??
          new URL("/services?check=" + grant.checkId, url).href
        );
      });
      return NextResponse.redirect(destination, { status: 303, headers });
    }
    const isJourney = path[0] === "journeys" && path[1] === journeyId;
    if (
      !post &&
      isJourney &&
      owner === sandboxOwner() &&
      path[2] === "services"
    )
      await dispatch(owner, true);
    const response = await transaction<Reply>(owner, async (s) => {
      const digest = hash(canonical([path, body]));
      if (post) {
        for (const [k, v] of Object.entries(s.receipts))
          if (v.expires < Date.now()) delete s.receipts[k];
        const receipt = s.receipts[key];
        if (receipt) {
          if (receipt.digest !== digest)
            throw new Problem(
              409,
              "idempotency_conflict",
              "This key was already used for different content.",
            );
          if (
            path.at(-1) === "launch" &&
            Date.parse(
              (receipt.response.data as { expiresAt: string }).expiresAt,
            ) <= Date.now()
          )
            throw new Problem(410, "expired", "Request a new link.");
          if (
            path[2] === "settlement-trackers" &&
            s.trackers.some(
              (t) =>
                t.id === (receipt.response.data as { id: string }).id &&
                t.status === "revoked",
            )
          )
            throw new Problem(410, "expired", "Tracking revoked.");
          return receipt.response;
        }
        if (
          s.audit.filter((x) => Date.parse(x.at) > Date.now() - 60000).length >=
          75
        )
          throw new Problem(429, "rate_limited", "Try again in one minute.");
      }
      const result = await route(s, owner, path, post, body, url);
      if (post) {
        s.receipts[key] = {
          digest,
          response: structuredClone(result),
          expires: Date.now() + 86400000,
        };
        s.audit.push({ at: now(), operation: path.join("/"), digest });
      }
      return result;
    });
    if (post && isJourney && owner === sandboxOwner()) await dispatch(owner);
    if (Buffer.isBuffer(response.data))
      return new NextResponse(new Uint8Array(response.data), {
        headers: {
          ...headers,
          "Content-Type": "application/pdf",
          "Content-Disposition": 'inline; filename="settled-preview.pdf"',
        },
      });
    return NextResponse.json(response.data, {
      status: response.status,
      headers,
    });
  } catch (error) {
    const e =
      error instanceof Problem
        ? error
        : new Problem(500, "internal_error", "Unable to process this request.");
    if (!(error instanceof Problem))
      console.error(
        "Integration request failed",
        error instanceof Error ? error.name : "Unknown error",
      );
    return NextResponse.json(
      {
        code: e.code,
        message: e.message,
        retryable: e.status === 503 || e.status === 429,
        requestId: id(),
      },
      {
        status: e.status,
        headers: {
          ...headers,
          "Content-Type": "application/problem+json",
          ...(e.status === 429 ? { "Retry-After": "60" } : {}),
        },
      },
    );
  }
}
export { handler as GET, handler as POST };
