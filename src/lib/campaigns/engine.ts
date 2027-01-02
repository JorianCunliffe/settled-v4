import { calculateTerms } from "./terms";
import {
  bridgeBlocks,
  processMail,
  newText,
  reviewBridge,
  resetBridge,
} from "./bridge";
import { pilotSale } from "./mail-settings";
import { active, aliases, identityChange, revoke, parties } from "./identity";
import type { MailFile } from "./model";
import { randomUUID as uid } from "node:crypto";
import {
  buildDemoJourney,
  stateMeta,
  transitionJourney,
  type SellerJourney,
  type JourneyActor,
} from "../seller-journey";
import {
  aggregate,
  campaignMoves,
  local,
  channels,
  dates,
  measures,
  metrics,
  money,
  type Book,
  type Campaign,
  type Dashboard,
  type Mail,
  type Party,
  type Role,
  type Stats,
} from "./model";
import { extract } from "./extract";
import { monthlyEarnings } from "./performance";
import {
  emptyFeedback,
  finalPrompt,
  hasFinal,
  publicRatings,
  reached,
  type SellerFeedback,
} from "./ratings";
import { settlement } from "./commission";

function agencyBasisPoints(p: Input) {
  const value = String(p.commissionRate ?? "2.5");
  check(
    /^\d{1,3}(\.\d{1,2})?$/.test(value) && +value > 0 && +value <= 100,
    "Use a commission between 0.01% and 100% with up to two decimal places.",
  );
  return Math.round(+value * 100);
}
export type Actor = {
  role: Role;
  demo: boolean;
  scope: string;
  id: string;
};
export type Input = Record<string, unknown>;
export class Invalid extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function check(
  value: unknown,
  message = "That action is unavailable.",
  status = 400,
): asserts value {
  if (!value) throw new Invalid(message, status);
}
function str(input: Input, key: string, max = 120, optional = false) {
  const v = input[key];
  if (optional && (v == null || v === "")) return "";
  check(
    typeof v === "string" && v.trim() && v.length <= max && !v.includes("\0"),
    "Check " + key + ".",
  );
  return v.trim();
}
function num(input: Input, key: string, min = 0, max = 1000000000) {
  const value = input[key];
  check(
    (typeof value === "number" ||
      (typeof value === "string" && /^\d+$/.test(value))) &&
      Number.isSafeInteger(+value) &&
      +value >= min &&
      +value <= max,
    "Check " + key + ".",
  );
  return +value;
}
function email(input: Input) {
  const value = str(input, "email", 200).toLowerCase();
  check(
    /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(value),
    "Check the contact email.",
  );
  return value;
}
function event(s: Campaign, at: string, actor: Role, action: string) {
  s.last = at;
  s.history.push({ at, actor, action });
}
function post(
  s: Campaign,
  at: string,
  from: Mail["from"],
  to: Party,
  subject: string,
  body: string,
  relay: boolean,
  remoteId?: string,
) {
  const stage = s.journey.currentState;
  check(s.mail.length < 1000, "This mailbox is full.");
  const message: Mail = {
    id: uid(),
    from,
    to,
    at,
    subject,
    body,
    stage,
    facts: extract(stage, newText(body)),
    delivery:
      !s.direct && relay && pilotSale(s.id) && s.contactApproved
        ? "Queued"
        : "Delivered in app",
    ...(remoteId ? { remoteId } : {}),
  };
  if (message.delivery === "Queued")
    message.transport = { revision: s.aliases[to], analyse: from !== "system" };
  s.mail.push(message);
  return message;
}
function combinedReport(s: Campaign) {
  const m = metrics(s);
  return [
    m.sources.length
      ? `Views: ${m.views}; Clicks: ${m.clicks}; Saves: ${m.saves}; Enquiries: ${m.enquiries}; Bookings: ${m.bookings}`
      : "No portal figures reported yet.",
    `Parties: ${m.parties}; Offers: ${m.offers}`,
  ].join("\n");
}
export function tick(s: Campaign, at: string, relay: boolean) {
  if (
    s.journey.currentState !== "live_on_portals" ||
    !s.nextCheck ||
    s.nextCheck > at
  )
    return;
  // Send a single catch-up if the scheduler has been offline for multiple weeks.
  const due = relay ? at : s.nextCheck;
  post(
    s,
    due,
    "system",
    "agent",
    "Campaign performance check",
    "Please send the seller an update on enquiries, inspections, buyer feedback, offers and next steps within 48 hours.\n" +
      combinedReport(s),
    relay,
  );
  if (s.nextCheck !== s.journey.timeline[s.journey.timeline.length - 1].at) {
    for (const party of ["agent", "seller"] as const)
      post(
        s,
        due,
        "system",
        party,
        "Weekly campaign summary",
        combinedReport(s) +
          "\n" +
          (s.opens.filter((o) => o.reported).slice(-1)[0]?.feedback ||
            "Awaiting inspection feedback."),
        relay,
      );
  }
  do {
    s.nextCheck = dates(s.nextCheck, 168);
  } while (s.nextCheck <= at);
}
export function communicate(
  s: Campaign,
  at: string,
  from: Party,
  subject: string,
  body: string,
  relay: boolean,
  remoteId?: string,
  data: {
    parentId?: string;
    files?: MailFile[];
    mode?: "auto" | "observe";
  } = {},
) {
  check(!/[\r\n]/.test(subject), "Invalid subject.");
  const message = post(
    s,
    at,
    s.direct ? "system" : from,
    from === "seller" ? "agent" : "seller",
    subject,
    body,
    relay,
    remoteId,
  );
  if (data.parentId) {
    check(
      s.mail.some(
        (x) =>
          x.id === data.parentId &&
          x.id !== message.id &&
          (x.from === from || x.to === from),
      ),
      "This message is unavailable.",
      409,
    );
    message.parentId = data.parentId;
  }
  if (data.files?.length) message.files = data.files;
  if (!s.direct && data.mode) {
    processMail(s, message, data.mode);
    if (s.prepMandate && s.prepMandate.revision !== mandateRevision(s))
      delete s.prepMandate;
  }
  // A labelled agent reply can satisfy one outstanding inspection. No fuzzy matching.
  if (
    from === "agent" &&
    message.stage === "live_on_portals" &&
    (!remoteId ||
      (data.mode === "auto" &&
        message.parentId &&
        s.mail.some(
          (x) =>
            x.id === message.parentId &&
            x.from === "system" &&
            x.subject === "Open home results due" &&
            s.opens.some((o) => !o.reported && o.at === x.at),
        )))
  ) {
    const waiting = s.opens.filter((o) => !o.reported);
    const f = message.facts.fields;
    if (
      waiting.length === 1 &&
      /^\d{1,4}$/.test(f.Parties) &&
      /^\d{1,4}$/.test(f.Offers) &&
      f.Feedback
    ) {
      Object.assign(waiting[0], {
        reported: at,
        parties: +f.Parties,
        offers: +f.Offers,
        feedback: f.Feedback,
      });
    }
  }
  event(
    s,
    at,
    s.direct ? "coordinator" : from,
    remoteId ? "Received by email · " + subject : "Sent · " + subject,
  );
  return message;
}
export function visible(b: Book, a: Actor) {
  const { role, id, demo, scope } = a;
  if (role === "owner")
    return b.sales.filter((s) => s.org === scope && s.verified);
  if (role === "agent")
    return b.sales.filter((s) =>
      demo
        ? !!s.agent && s.agent === scope
        : b.agents.some((x) => x.id === s.agent && x.userId === id),
    );
  if (role === "seller")
    return b.sales.filter((s) => (demo ? s.id === scope : s.sellerId === id));
  if (a.demo || role === "admin") return b.sales;
  if (role === "coordinator")
    return b.sales.filter((s) => s.coordinatorId === id);
  return [];
}
function ownAgent(agent: Book["agents"][number], actor: Actor) {
  return (
    actor.role === "agent" &&
    (actor.demo ? agent.id === actor.scope : agent.userId === actor.id)
  );
}
export function saveSellerFeedback(
  feedback: SellerFeedback,
  journey: SellerJourney,
  p: Input,
  at: string,
) {
  const stage = reached(journey).find((state) => state === p.stage);
  check(stage, "Choose a stage that this sale has reached.");
  if (p.kind === "privateNote") {
    check(
      feedback.notes.length < 100,
      "The private note limit for this sale has been reached.",
    );
    feedback.notes.push({ stage, at, text: str(p, "text", 2000) });
    return;
  }
  check(p.kind === "rating", "Unknown review action.");
  const stars = num(p, "stars", 1, 5);
  const comment = str(p, "comment", 1200, true);
  check(stage !== "settled" || !!comment, finalPrompt);
  const row = { stage, stars, comment };
  const previous = feedback.ratings.findIndex((r) => r.stage === stage);
  if (previous < 0) feedback.ratings.push(row);
  else feedback.ratings[previous] = row;
}

export function view(
  b: Book,
  a: Actor,
  relay: boolean,
  ai: boolean,
): Dashboard {
  const asOf = b.asOf || new Date().toISOString();
  const data = visible(b, a);
  const staff = a.role === "admin" || a.role === "coordinator";
  const owner = a.role === "owner";
  const people = !a.demo
    ? []
    : a.role === "seller"
      ? b.sales.map((s) => ({ id: s.id, name: s.journey.sellerName }))
      : a.role === "agent"
        ? b.agents.map(({ id, name }) => ({ id, name }))
        : owner
          ? b.groups.map(({ id, name }) => ({ id, name }))
          : [];
  const groups = (
    owner ? b.groups.filter((g) => g.id === a.scope) : b.groups
  ).map(({ id, name }) => ({ id, name }));
  const summaryFor = (rows: Campaign[]) => {
    const result = aggregate(rows, asOf);
    if (owner) {
      result.fees =
        result.net =
        result.commissions =
        result.agentShare =
        result.unallocated =
          0;
    }
    return result;
  };
  const partners =
    staff || owner
      ? groups.map((g) => ({
          ...g,
          policies: [
            ...new Set(
              data
                .filter((s) => s.org === g.id && s.sold?.rule)
                .map(
                  (s) => s.sold!.rule!.version + " · " + s.sold!.rule!.basis,
                ),
            ),
          ],
          summary: summaryFor(data.filter((s) => s.org === g.id && s.verified)),
        }))
      : [];
  const sales = owner
    ? []
    : staff
      ? data
      : data.map((s) => ({
          ...s,
          feeRule: undefined,
          member: "",
          sellerId: "",
          contact: "",
          sold: s.sold
            ? {
                ...s.sold,
                rule: undefined,
                verifiedAtCalculation: undefined,
                fee: 0,
                benefit: 0,
                rate: 0,
                commission:
                  a.role === "agent" && s.sold.commission
                    ? { ...s.sold.commission, unallocated: 0 }
                    : undefined,
              }
            : undefined,
          mail: s.mail
            .filter((m) => m.from === a.role || m.to === a.role)
            .map((m) => ({ ...m, remoteId: undefined })),
        }));
  return {
    version: b.version,
    // Private notes never travel in a campaign, history entry or agent-facing DTO.
    sellerFeedback: Object.fromEntries(
      sales.flatMap((s) => {
        const record = b.sellerFeedback?.[s.id];
        if (
          !record ||
          (!record.ratings.length && a.role !== "admin" && a.role !== "seller")
        )
          return [];
        if (a.role === "admin" || a.role === "seller") return [[s.id, record]];
        if (a.role === "agent" && !s.journey.appointedAgentId) return [];
        return [[s.id, { ratings: record.ratings, notes: [] }]];
      }),
    ),
    publicRatings: owner
      ? []
      : (a.role === "seller" ? b.sales : data).flatMap((s) =>
          publicRatings(
            s.direct ? "" : s.journey.appointedAgentId || "",
            b.sellerFeedback?.[s.id],
          ),
        ),

    statement: owner
      ? data.flatMap((s) => {
          const at = s.journey.timeline.find((t) => t.to === "settled")?.at;
          if (!at || !s.sold || !s.verified) return [];
          const { benefit, saving, rate, commission } = s.sold;
          return [
            {
              month: local(at).slice(0, 7),
              direct: !!s.direct,
              benefit,
              saving,
              rate,
              total: commission?.total,
              basis: s.sold.rule?.basis,
              version: s.sold.rule?.version,
            },
          ];
        })
      : [],
    earnings: owner ? monthlyEarnings(data) : [],
    reviews: (b.reviews || []).filter(
      (note) =>
        staff || b.agents.some((x) => x.id === note.agentId && ownAgent(x, a)),
    ),
    asOf,
    demo: a.demo,
    role: a.role,
    scope: a.scope,
    people,
    groups,
    partners,
    sales: sales.map((s) => ({
      ...s,
      contactApproved:
        relay &&
        active(
          b,
          b.sales.find((x) => x.id === s.id)!,
        ),
      mailPilot: relay && pilotSale(s.id),
      relayAuth: undefined,
      coordinatorId: a.role === "admin" ? s.coordinatorId : undefined,
      prepMandate: s.prepMandate
        ? { ...s.prepMandate, actorId: "" }
        : undefined,
      mail: s.mail.map((m) => ({
        ...m,
        transport: undefined,
        remoteId: undefined,
      })),
    })),
    summary: summaryFor(owner ? data : sales),
    relay,
    ai,
    agents: owner
      ? []
      : staff
        ? b.agents
        : b.agents
            .filter((x) => a.role === "seller" || ownAgent(x, a))
            .map((x) => ({
              ...x,
              email: a.role === "agent" ? x.email : "",
              phone: a.role === "agent" ? x.phone : "",
              userId: "",
            })),
  };
}
export function mutate(
  b: Book,
  a: Actor,
  p: Input,
  relay: boolean,
  domain: string,
  files: MailFile[] = [],
) {
  const { role, demo } = a;
  const staff = role === "coordinator" || role === "admin";
  const allow = (ok: boolean) =>
    check(ok, "This role cannot perform that action.", 403);
  check(
    p.version === String(b.version),
    "The dashboard changed. Refresh before saving.",
    409,
  );
  const kind = p.kind;
  b.version++;
  if (kind === "group") {
    allow(role === "admin");
    const name = str(p, "name");
    check(
      b.groups.length < 100 &&
        !b.groups.some((g) => g.name.toLowerCase() === name.toLowerCase()),
      "Check the organisation name.",
    );
    b.groups.push({ id: uid(), name });
    return;
  }
  if (kind === "agent") {
    allow(role === "admin");
    const contact = email(p);
    const userId = demo ? uid() : str(p, "userId");
    check(
      b.agents.length < 200 &&
        !b.agents.some((g) => g.email === contact || g.userId === userId),
      "Check the agent email and account.",
    );
    b.agents.push({
      id: uid(),
      name: str(p, "name"),
      agency: str(p, "agency"),
      suburb: str(p, "suburb"),
      specialty: str(p, "specialty"),
      email: contact,
      phone: str(p, "phone", 30),
      userId,
    });
    return;
  }
  const at = demo
    ? new Date(str(p, "at", 32) + "+10:00").toISOString()
    : new Date().toISOString();
  check(
    !demo || (at >= "2000" && at < "2100"),
    "Choose a valid Brisbane date.",
  );
  if (demo && (!b.asOf || b.asOf < at)) b.asOf = at;
  if (kind === "review") {
    const agent = b.agents.find((x) => x.id === p.agentId);
    check(
      agent &&
        (staff || ownAgent(agent, a)) &&
        (role === "agent" || role === "admin" || role === "coordinator"),
      "You cannot add feedback for this agent.",
      403,
    );
    const notes = (b.reviews ??= []);
    check(notes.length < 2000, "This portfolio has reached its note limit.");
    notes.push({
      id: uid(),
      agentId: agent.id,
      at,
      author: role,
      text: str(p, "text", 1200),
    });
    return;
  }
  if (kind === "clock") {
    allow(demo && role === "admin");
    check(at === b.asOf, "The portfolio clock can only advance.");
    for (const s of b.sales) tick(s, at, false);
    return;
  }
  if (kind === "start") {
    allow(role === "seller");
    const id = uid();
    const group = b.groups.find((g) => g.id === p.org);
    const agent = b.agents.find((g) => g.id === p.agent);
    const direct = p.agent === "direct";
    check(
      (agent || direct) && b.sales.length < 200,
      "Select an agent or a direct sale.",
    );
    const j = buildDemoJourney("intake");
    j.id = id;
    j.sellerName = str(p, "name");
    j.propertyAddress = str(p, "address");
    j.targetPrice = money(num(p, "target", 1));
    j.appointedAgentId = null;
    j.documents = [];
    if (direct)
      j.checklist = j.checklist
        .filter((t) => !["agent_matching", "agent_appointed"].includes(t.state))
        .map((t) => ({
          ...t,
          owner: t.owner === "agent" ? "coordinator" : t.owner,
        }));
    j.agentCandidates = !agent
      ? []
      : [
          {
            id: agent.id,
            name: agent.name,
            suburb: agent.suburb,
            specialty: agent.specialty,
            rating: 0,
          },
        ];
    j.timeline = [
      { at, actor: "seller", from: null, to: "intake", note: "Sale opened" },
    ];
    check(
      !b.sales.some(
        (s) =>
          s.journey.propertyAddress.toLowerCase() ===
            j.propertyAddress.toLowerCase() && !s.sold,
      ),
      "This property already has an open sale.",
    );

    const sale: Campaign = {
      id,
      journey: j,
      agent: agent?.id || "",
      direct,
      org: group?.id || "",
      member: group ? str(p, "member", 40) : "",
      verified: false,
      reports: 0,
      sellerId: demo ? uid() : a.id,
      contact: email(p),
      aliases: aliases(domain),
      description: str(p, "description", 200),
      last: at,
      note: "",
      history: [],
      mail: [],
      stats: [],
      opens: [],
      offers: [],
    };
    event(
      sale,
      at,
      role,
      agent
        ? "Started the sale and nominated " + agent.name
        : "Started a direct sale through Settled",
    );
    b.sales.push(sale);
    return id;
  }
  const s = visible(b, a).find((x) => x.id === p.id);
  check(s && role !== "owner", "Sale unavailable.", 403);
  check(
    at >= s.last && (!s.mail.length || at >= s.mail[s.mail.length - 1].at),
    "Choose a time after the last activity.",
  );
  if (kind === "rating" || kind === "privateNote") {
    allow(role === "seller");
    const feedback = ((b.sellerFeedback ??= {})[s.id] ??= emptyFeedback());
    saveSellerFeedback(feedback, s.journey, p, at);
    return;
  }
  tick(s, at, relay);
  const j = s.journey;
  const stage = j.currentState;
  const live = stage === "live_on_portals";
  const handling = role === "agent" || (s.direct && role === "coordinator");
  if (kind === "commission") {
    allow(staff && demo && !!s.sold && !s.direct);
    const terms = settlement(
      s.sold!.price,
      false,
      !!s.org && s.verified,
      agencyBasisPoints(p),
    );
    Object.assign(s.sold!, terms);
    event(
      s,
      at,
      role,
      "Updated example commission to " + terms.commission.percent + "%",
    );
    return;
  }
  if (
    kind === "requestVerification" ||
    kind === "verifyInbox" ||
    kind === "disableRelay"
  ) {
    const failure = identityChange(b, s, a, p, relay, at, domain);
    if (failure) return { verificationError: failure };
    if (kind === "verifyInbox" && s.contactApproved) {
      for (const to of parties)
        post(
          s,
          at,
          "system",
          to,
          "Your Settled property mailbox is ready",
          "Use Reply to reach the " +
            (to === "agent" ? "seller" : "agent") +
            " through Settled. Settled records this conversation and analyses messages to update the sale checklist. You can turn forwarding off in your property mailbox.",
          true,
        );
    }
  } else if (kind === "bridgeReview") {
    allow(demo || (active(b, s) && automationMode(s) === "auto"));
    try {
      reviewBridge(s, str(p, "findingId"), role, str(p, "action"), at);
    } catch (e) {
      throw new Invalid(
        e instanceof Error ? e.message : "Review unavailable.",
        409,
      );
    }
    if (s.prepMandate && s.prepMandate.revision !== mandateRevision(s))
      delete s.prepMandate;
  } else if (kind === "togglePrepMandate") {
    allow(
      (demo || (active(b, s) && automationMode(s) === "auto")) &&
        role === "agent" &&
        j.appointedAgentId === s.agent &&
        stage === "prep_in_progress" &&
        s.bridge?.mode === "auto" &&
        !!s.bridge.photo &&
        !s.bridge.photo.hold,
    );
    if (s.prepMandate) delete s.prepMandate;
    else s.prepMandate = { actorId: a.id, at, revision: mandateRevision(s) };
    event(
      s,
      at,
      role,
      s.prepMandate
        ? "Authorised Ready to List after all preparation approvals"
        : "Cancelled automatic readiness",
    );
  } else if (kind === "assignCoordinator") {
    allow(!demo && role === "admin");
    s.coordinatorId = str(p, "coordinatorId", 120);
    event(s, at, role, "Assigned sale concierge");
  } else if (kind === "verify") {
    allow(staff && !!s.org && !s.verified && !s.sold);
    check(
      !b.sales.some(
        (x) =>
          x.org === s.org &&
          x.member === s.member &&
          x.verified &&
          x.contact !== s.contact,
      ),
      "Member already linked to another account.",
    );
    s.verified = true;
    s.verifiedAt = at;
    s.reports = num(p, "reports", 0, 100);
    event(
      s,
      at,
      role,
      "Membership confirmed · " + s.reports + " property reports recorded",
    );
  } else if (kind === "mail") {
    check(
      !s.sold?.closed && !s.direct && (role === "seller" || role === "agent"),
      "Use a participant mailbox.",
      403,
    );
    communicate(
      s,
      at,
      role,
      str(p, "subject", 150),
      str(p, "body", 16000),
      relay && active(b, s),
      undefined,
      {
        parentId: str(p, "parentId", 120, true) || undefined,
        files,
        mode: demo
          ? "auto"
          : relay && active(b, s)
            ? automationMode(s)
            : undefined,
      },
    );
  } else if (kind === "task") {
    const tasks = j.checklist.filter(
      (t) =>
        t.state === stage &&
        t.owner === role &&
        !t.done &&
        (p.title === t.title || p.title === "all"),
    );
    allow(tasks.length > 0);
    if (
      stage === "settled" &&
      j.checklist.every((t) => t.state !== stage || t.done || tasks.includes(t))
    )
      check(hasFinal(b.sellerFeedback?.[s.id]), finalPrompt, 409);
    for (const t of tasks) {
      check(
        !bridgeBlocks(s, t),
        "Resolve the outstanding photography request in Email first.",
        409,
      );
      if (live && !s.direct && t.owner === "agent")
        check(
          s.opens.length && s.opens.every((o) => o.reported),
          "Send the seller an inspection update first.",
        );
      t.done = true;
      event(s, at, role, t.title);
    }
    if (s.sold && j.checklist.every((t) => t.state !== "settled" || t.done)) {
      s.sold.closed = at;
      revoke(s);
    }
  } else if (kind === "note") {
    allow(staff || role === "agent" || role === "seller");
    s.note = str(p, "note", 250);
    event(s, at, role, s.note);
  } else if (kind === "stats") {
    allow((role === "agent" || staff) && live);
    const channel = str(p, "channel");
    check(channels.includes(channel), "Unknown portal.");
    const values = Object.fromEntries(
      measures.map((k) => [k, num(p, k)]),
    ) as Stats;
    s.stats.push({ ...values, at, channel });
    event(
      s,
      at,
      role,
      channel + " · " + values.views + " views, " + values.clicks + " clicks",
    );
  } else if (kind === "open") {
    allow((role === "agent" || staff) && live);
    check(
      !s.opens.some((o) => !o.reported),
      "Send the previous inspection update first.",
    );
    s.opens.push({ at });
    if (!s.direct)
      post(
        s,
        at,
        "system",
        "agent",
        "Open home results due",
        "Update the seller within 24 hours. Include Parties, Offers, Feedback and Next on separate labelled lines.",
        relay,
      );
    event(
      s,
      at,
      role,
      s.direct ? "Open home held" : "Open home held · agent report requested",
    );
  } else if (kind === "report") {
    allow(live && !!handling && s.opens.some((o) => !o.reported));
    const feedback = str(p, "feedback", 220);
    const next = str(p, "next", 180);
    check(!/[;\n\r]/.test(feedback + next), "Use one sentence per field.");
    communicate(
      s,
      at,
      "agent",
      "Open home update",
      `Parties: ${num(p, "parties", 0, 9999)}\nOffers: ${num(p, "offers", 0, 9999)}\nFeedback: ${feedback}\nNext: ${next}`,
      relay,
    );
  } else if (kind === "offer") {
    allow(
      !!handling && live && !s.offers.some((o) => o.decision === "Accepted"),
    );
    const amount = num(p, "amount", 1);
    const conditions = str(p, "conditions", 300);
    s.offers.push({ at, amount, conditions, decision: "Pending" });
    communicate(
      s,
      at,
      "agent",
      "Written offer for review",
      `Offer: ${money(amount)}\nTerms: ${conditions}\nNext: Seller to review`,
      relay,
    );
  } else if (kind === "decision") {
    const offer = s.offers[num(p, "index")];
    allow(role === "seller" && live && offer?.decision === "Pending");
    check(
      p.decision === "Countered" ||
        p.decision === "Accepted" ||
        p.decision === "Declined",
      "Select a response.",
    );
    if (p.decision === "Accepted")
      check(
        !s.offers.some((o) => o.decision === "Accepted"),
        "An offer was already accepted.",
      );
    offer.decision = p.decision;
    offer.decided = at;
    if (p.decision === "Countered") offer.counter = num(p, "counter", 1);
    if (!s.direct)
      communicate(
        s,
        at,
        "seller",
        "Offer response",
        `Offer: ${money(offer.amount)}\n${offer.decision}` +
          (offer.counter
            ? "\nCounter: " +
              money(offer.counter) +
              "\nNext: Agent to confirm the buyer’s position"
            : ""),
        relay,
      );
    else event(s, at, role, "Offer response · " + offer.decision);
  } else if (kind === "move") {
    const actor = role as JourneyActor;
    const move = campaignMoves(s, actor).find((m) => m.to === p.to);
    check(move, "Only the assigned role can advance this stage.", 403);
    const back =
      move.to === "intake" ||
      (stage === "under_offer" && move.to === "live_on_portals");
    if (!back)
      check(
        !bridgeBlocks(s),
        "Finish the outstanding photography request first.",
        409,
      );
    if (!back)
      check(
        j.checklist.filter((t) => t.state === stage).every((t) => t.done),
        "Finish the outstanding stage tasks first.",
      );
    const accepted = s.offers.find((o) => o.decision === "Accepted");
    if (live)
      check(
        accepted &&
          s.opens.every((o) => o.reported) &&
          !s.offers.some((o) => o.decision === "Pending"),
        "Report every inspection and resolve the offers first.",
      );
    if (back && accepted) accepted.decision = "Declined";
    if (move.to === "settled") {
      check(accepted, "An accepted offer is required.");
      const date = str(p, "date", 10);
      const source = str(p, "source", 300, true);
      check(
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          new Date(date).toISOString().startsWith(date) &&
          date <= dates(at, 10).slice(0, 10),
        "Check the sold date.",
      );
      check(
        !source ||
          /^https:\/\/(www\.)?(realestate\.com\.au|domain\.com\.au)\//.test(
            source,
          ),
        "Use a realestate.com.au or Domain URL.",
      );
      const saving = num(p, "saving");
      const terms =
        s.feeRule && !demo && !s.direct
          ? calculateTerms(
              accepted.amount,
              false,
              !!s.org && s.verified,
              s.feeRule,
            )
          : settlement(
              accepted.amount,
              !!s.direct,
              !!s.org && s.verified,
              s.direct ? 100 : agencyBasisPoints(p),
            );
      s.sold = {
        price: accepted.amount,
        date,
        source,
        saving,
        ...terms,
      };
    }
    const note = str(p, "reason", 240, true) || s.note || move.label;
    s.journey = s.direct
      ? {
          ...j,
          currentState: move.to,
          checklist: j.checklist.map((t) =>
            t.state === move.to ? { ...t, done: false } : t,
          ),
          timeline: [
            ...j.timeline,
            { at, actor, from: stage, to: move.to, note },
          ],
        }
      : transitionJourney({
          journey: j,
          actor,
          to: move.to,
          agentId: s.agent,
          note,
        });
    s.journey.timeline[s.journey.timeline.length - 1].at = at;
    delete s.prepMandate;
    resetBridge(s);
    s.note = "";
    s.nextCheck = !s.direct && move.to === "live_on_portals" ? at : undefined;
    tick(s, at, relay);
    event(s, at, role, stateMeta[move.to].label + " · " + note);
  } else throw new Invalid("Unknown action.");
  if (["task", "bridgeReview", "togglePrepMandate"].includes(String(kind)))
    applyMandate(b, s, at, demo, relay, domain);
}

export function automationMode(s: Campaign) {
  const allow = process.env.CAMPAIGN_AUTO_SALES?.split(",").map((x) =>
    x.trim(),
  );
  if (
    !s.contactApproved ||
    !pilotSale(s.id) ||
    s.relayDisabled ||
    process.env.CAMPAIGN_BRIDGE_MODE === "off"
  )
    return undefined;
  return process.env.CAMPAIGN_BRIDGE_MODE === "auto" && allow?.includes(s.id)
    ? "auto"
    : "observe";
}
function mandateRevision(s: Campaign) {
  const p = s.bridge?.photo;
  return JSON.stringify([
    s.agent,
    s.journey.timeline.length,
    p?.requestId,
    p?.selected,
    p?.files,
    p?.hold,
  ]);
}
export function applyMandate(
  b: Book,
  s: Campaign,
  at: string,
  demo: boolean,
  relay: boolean,
  domain: string,
) {
  const m = s.prepMandate;
  if (
    !m ||
    s.journey.currentState !== "prep_in_progress" ||
    s.bridge?.photo?.step !== "done" ||
    bridgeBlocks(s) ||
    m.revision !== mandateRevision(s) ||
    (!demo &&
      (automationMode(s) !== "auto" ||
        !b.agents.some((x) => x.id === s.agent && x.userId === m.actorId)))
  )
    return;
  const tasks = s.journey.checklist.filter(
    (t) => t.state === "prep_in_progress",
  );
  if (!tasks.length || tasks.some((t) => !t.done)) return;
  // A delegated move is subject to the normal campaign checks and can only target Ready to List.
  mutate(
    b,
    { role: "agent", demo, scope: s.agent, id: m.actorId },
    {
      kind: "move",
      id: s.id,
      to: "ready_for_listing",
      version: String(b.version),
      at: new Date(Date.parse(at) + 36e6).toISOString().slice(0, 19),
      reason: "Preparation complete under agent authority recorded " + m.at,
    },
    relay,
    domain,
  );
}

// A reminder references one outstanding evidence version. A changed or closed
// request invalidates it before dispatch. Never send a reminder before delivery.
export function outstanding(s: Campaign, at: string) {
  const p = s.bridge?.photo;
  const items: { key: string; owner: Party; source: string }[] = [];
  const now = Date.parse(at);
  if (p && !p.hold && p.step !== "done") {
    const m = s.mail.find((x) => x.id === p.sourceId);
    if (
      m &&
      (p.due
        ? at > p.due
        : now - Date.parse(m.transport?.statusAt || m.at) >= 48 * 3600000)
    )
      items.push({
        key: [p.requestId, p.sourceId, p.step, p.due].join(":"),
        owner: p.owner,
        source: m.id,
      });
  }
  for (const e of s.bridge?.events || [])
    if (
      e.status === "review" &&
      e.due &&
      e.due < at &&
      (e.owner === "seller" || e.owner === "agent")
    )
      items.push({ key: e.id, source: e.mailId, owner: e.owner });
  return items;
}
export function remind(b: Book, s: Campaign, at: string) {
  if (!active(b, s) || automationMode(s) !== "auto") return;
  for (const item of outstanding(s, at)) {
    if (
      s.mail.some((m) => m.transport?.reminder === item.key) ||
      !s.mail.some((m) => m.id === item.source && m.delivery === "Delivered") ||
      s.mail.length >= 999
    )
      continue;
    const m = post(
      s,
      at,
      "system",
      item.owner,
      "Sale follow-up",
      "A task is waiting for you in your Settled property mailbox. Please check the current request there. Replies to this email go to the other participant.",
      true,
    );
    m.transport!.reminder = item.key;
  }
}
