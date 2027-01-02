import { bridgeNext, bridgeAlerts, type BridgeState } from "./bridge";
import type { SellerFeedback, PublicRating } from "./ratings";
import { sumMoney, retained, type Commission } from "./commission";
import {
  journeyStates,
  stateMeta,
  actorLabels,
  getForwardTransition,
  getAvailableTransitions,
  type JourneyActor,
  type SellerJourney,
  type JourneyState,
} from "../seller-journey";

export const roles = {
  admin: "Settled",
  owner: "Organisation owner",
  coordinator: "Concierge",
  agent: "Agent",
  seller: "Seller",
};
export type Role = keyof typeof roles;
export type Party = "agent" | "seller";
export type Group = { id: string; name: string; rate?: number };
export type Agent = {
  id: string;
  name: string;
  agency: string;
  suburb: string;
  specialty: string;
  email: string;
  phone: string;
  userId: string;
};
export type Facts = {
  summary: string;
  next: string;
  fields: Record<string, string>;
  source: "Rules" | "AI";
};
export type MailFile = {
  id: string;
  name: string;
  type: string;
  size: number;
  inline?: boolean;
};
export type Mail = {
  parentId?: string;
  files?: MailFile[];
  /** Internal transport data is never returned to participants. */
  transport?: {
    reminder?: string;
    inbound?: string;
    rfcId?: string;
    providerId?: string;
    originalKey?: string;
    leaseUntil?: number;
    firstAttempt?: number;
    retryAt?: number;
    receipt?: string;
    statusAt?: string;
    aiLease?: number;
    analyse?: boolean;
    revision?: string;
    referenceIds?: string[];
  };
  id: string;
  from: Party | "system";
  to: Party;
  subject: string;
  body: string;
  at: string;
  stage: JourneyState;
  facts: Facts;
  delivery:
    | "Delivered in app"
    | "Queued"
    | "Relayed"
    | "Retry"
    | "Delivered"
    | "Bounced"
    | "Failed"
    | "Delayed"
    | "Complaint"
    | "Cancelled";
  remoteId?: string;
  attempts?: number;
  aiAttempts?: number;
};
export const channels = [
  "realestate.com.au",
  "Domain",
  "Agency website",
  "Social media",
  "Settled",
];
export const measures = [
  "views",
  "clicks",
  "saves",
  "enquiries",
  "bookings",
  "floorplans",
] as const;
export type Stats = Record<(typeof measures)[number], number>;
export type Snapshot = Stats & {
  channel: string;
  at: string;
  feedId?: string;
  observed?: string;
};
export type Inspection = {
  at: string;
  parties?: number;
  offers?: number;
  feedback?: string;
  reported?: string;
};
export type Offer = {
  at: string;
  amount: number;
  conditions: string;
  decision: "Pending" | "Countered" | "Accepted" | "Declined";
  counter?: number;
  decided?: string;
};
export type Campaign = {
  bridge?: BridgeState;
  relayConsent?: Partial<Record<Party, boolean>>;
  relayVerified?: Partial<Record<Party, boolean>>;
  relayDisabled?: boolean;
  mailPilot?: boolean;
  relayAuth?: Partial<
    Record<
      Party,
      {
        binding: string;
        nonce: string;
        issued: number;
        tries: number;
        lease?: number;
        providerId?: string;
        sent?: boolean;
        verifiedAt?: string;
        consentAt: string;
      }
    >
  >;
  bridgeExample?: boolean;
  coordinatorId?: string;
  prepMandate?: { actorId: string; at: string; revision: string };
  id: string;
  journey: SellerJourney;
  org: string;
  member: string;
  verified: boolean;
  verifiedAt?: string;
  reports: number;
  agent: string;
  direct?: boolean;
  sellerId: string;
  contact: string;
  contactApproved?: boolean;
  aliases: Record<Party, string>;
  description: string;
  last: string;
  note: string;
  history: { at: string; actor: Role; action: string }[];
  mail: Mail[];
  stats: Snapshot[];
  opens: Inspection[];
  offers: Offer[];
  nextCheck?: string;
  feeRule?: import("./terms").FeeRule;
  sold?: {
    rule?: import("./terms").FeeRule;
    verifiedAtCalculation?: boolean;
    price: number;
    date: string;
    source: string;
    fee: number;
    commission?: Commission;
    saving: number;
    benefit: number;
    rate: number;
    closed?: string;
  };
};
export type ReviewNote = {
  id: string;
  agentId: string;
  at: string;
  author: "agent" | "admin" | "coordinator";
  text: string;
};
export type Book = {
  relayRequests?: { at: number; recipient: string; user: string }[];
  sellerFeedback?: Record<string, SellerFeedback>;
  reviews?: ReviewNote[];
  version: number;
  groups: Group[];
  agents: Agent[];
  sales: Campaign[];
  asOf?: string;
};
export const emptyBook = (): Book => ({
  version: 0,
  groups: [],
  agents: [],
  sales: [],
});
export const day = 86400000;
export const dates = (at: string, h: number) =>
  new Date(Date.parse(at) + h * 3600000).toISOString();
export const hours = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / 3600000;
export function duration(h: number) {
  if (h < 1) return Math.max(0, Math.round(60 * h)) + "m";
  return [
    Math.floor(h / 24) ? Math.floor(h / 24) + "d" : "",
    Math.floor(h % 24) ? Math.floor(h % 24) + "h" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
export const local = (at: string) => dates(at, 10).slice(0, 16);
export const stamp = (at: string) =>
  new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Brisbane",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(at));
export const dateLabel = (at: string) =>
  new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Brisbane",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(at));
export const money = (amount: number) =>
  "$" +
  amount.toLocaleString("en-AU", {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  });
export const targetHours = [48, 120, 72, 168, 48, 504, 720, 24];
export function periods(s: Campaign, asOf: string) {
  return s.journey.timeline.map((entry, i) => {
    const end = s.journey.timeline[i + 1]?.at || s.sold?.closed;
    const elapsed = hours(entry.at, end || asOf);
    const target = targetHours[journeyStates.indexOf(entry.to)];
    const responsible = getForwardTransition(entry.to)?.actor || "seller";
    return {
      state: entry.to,
      label: stateMeta[entry.to].label,
      at: entry.at,
      end,
      target,
      elapsed,
      over: Math.max(0, elapsed - target),
      owner:
        actorLabels[
          s.direct && responsible === "agent" ? "coordinator" : responsible
        ],
      reason: s.journey.timeline[i + 1]?.note || s.note,
    };
  });
}
export function metrics(s: Campaign) {
  const sources = channels
    .map((c) => [...s.stats].reverse().find((x) => x.channel === c))
    .filter((x): x is Snapshot => !!x);
  const total = Object.fromEntries(
    measures.map((k) => [k, sources.reduce((a, x) => a + x[k], 0)]),
  ) as Stats;
  return {
    ...total,
    sources,
    parties: s.opens.reduce((a, x) => a + (x.parties ?? 0), 0),
    reported: s.opens.filter((x) => x.reported).length,
    offers: Math.max(s.offers.length, ...s.opens.map((x) => x.offers || 0)),
  };
}
export function status(s: Campaign) {
  if (s.sold) return "Settled";
  if (
    s.journey.currentState === "live_on_portals" &&
    s.offers.some((o) => ["Countered", "Pending"].includes(o.decision))
  )
    return "Negotiating";
  if (
    s.journey.currentState === "prep_in_progress" &&
    s.journey.checklist.some((t) => t.title.includes("photography") && !t.done)
  )
    return "Photography";
  return stateMeta[s.journey.currentState].label;
}
export function campaignMoves(s: Campaign, role?: JourneyActor) {
  const stage = s.journey.currentState;
  if (!s.direct) return getAvailableTransitions(stage, role);
  const options =
    stage === "intake"
      ? getAvailableTransitions("agent_appointed")
      : getAvailableTransitions(stage);
  return options
    .map((m) => ({
      ...m,
      actor: m.actor === "agent" ? ("coordinator" as const) : m.actor,
    }))
    .filter((m) => !role || role === m.actor);
}
export function nextAction(s: Campaign) {
  const desk = s.direct ? "Concierge" : "Agent";
  const open = s.opens.find((o) => !o.reported);
  if (open) return desk + " · Send open home results";
  if (s.offers.some((o) => o.decision === "Pending"))
    return "Seller · Review offer";
  if (status(s) === "Negotiating") return desk + " · Follow up counteroffer";
  const waiting = bridgeNext(s);
  if (waiting) return waiting;
  const task = s.journey.checklist.find(
    (t) => !t.done && t.state === s.journey.currentState,
  );
  const move = s.direct
    ? campaignMoves(s).find(
        (m) =>
          m.to !== "live_on_portals" ||
          s.journey.currentState === "ready_for_listing",
      )
    : getForwardTransition(s.journey.currentState);
  return task
    ? actorLabels[task.owner] + " · " + task.title
    : move
      ? actorLabels[move.actor] + " · " + move.label
      : "Handover complete";
}
export function attention(s: Campaign, at: string) {
  const rows = periods(s, at);
  const current = rows[rows.length - 1];
  const open = s.opens.find((o) => !o.reported);
  const check = [...s.mail]
    .reverse()
    .find(
      (m) => m.from === "system" && m.subject === "Campaign performance check",
    );
  const issues = bridgeAlerts(s, at);
  if (
    s.mail.some((m) => ["Failed", "Bounced", "Complaint"].includes(m.delivery))
  )
    issues.push("Email delivery needs attention");
  if (!s.sold && current.over > 0)
    issues.push(duration(current.over) + " over target");
  if (open && hours(open.at, at) > 24) issues.push("Open home update overdue");
  if (
    check &&
    s.nextCheck &&
    hours(check.at, at) > 48 &&
    !s.mail.some(
      (m) =>
        m.from === "agent" && m.at >= check.at && m.stage === "live_on_portals",
    )
  )
    issues.push("Campaign reply overdue");
  return issues;
}
export function aggregate(sales: Campaign[], at: string) {
  const closed = sales.filter((s) => s.sold);
  const rows = sales.map((s) => periods(s, at));
  const stages = journeyStates.map((state, i) => {
    const all = rows.flat().filter((r) => r.label === stateMeta[state].label);
    const done = all.filter((r) => r.end);
    return {
      state,
      name: stateMeta[state].label,
      mean: done.length
        ? done.reduce((a, t) => a + t.elapsed, 0) / done.length
        : 0,
      count: done.length,
      late: all.filter((r) => r.over > 0).length,
      current: sales.filter((s) => !s.sold && s.journey.currentState === state)
        .length,
      target: targetHours[i],
    };
  });
  const opens = sales.flatMap((s) => s.opens);
  const reported = opens.filter((o) => o.reported);
  const sum = (fn: (s: Campaign) => number) =>
    sales.reduce((n, s) => n + fn(s), 0);
  return {
    stages,
    starts: sales.length,
    members: new Set(
      sales.filter((s) => s.verified).map((s) => s.org + "/" + s.member),
    ).size,
    reports: sum((s) => s.reports),
    closed: closed.length,
    active: sales.length - closed.length,
    volume: sum((s) => s.sold?.price || 0),
    saving: sum((s) => s.sold?.saving || 0),
    benefit: sumMoney(closed.map((s) => s.sold!.benefit)),
    fees: sumMoney(closed.map((s) => s.sold!.fee)),
    net: sumMoney(closed.map((s) => retained(s.sold!))),
    commissions: sumMoney(closed.map((s) => s.sold!.commission?.total || 0)),
    agentShare: sumMoney(closed.map((s) => s.sold!.commission?.agent || 0)),
    unallocated: sumMoney(
      closed.map((s) => s.sold!.commission?.unallocated || 0),
    ),
    alerts: sales.filter((s) => attention(s, at).length).length,
    opens: opens.length,
    reported: reported.length,
    onTime: reported.filter((o) => hours(o.at, o.reported!) <= 24).length,
    lateReports: opens.filter((o) => hours(o.at, o.reported || at) > 24).length,
    views: sum((s) => metrics(s).views),
    clicks: sum((s) => metrics(s).clicks),
    visits: sum((s) => metrics(s).parties),
    offers: sum((s) => metrics(s).offers),
    emails: sum((s) => s.mail.length),
    average: closed.length
      ? closed.reduce(
          (n, s) =>
            n +
            hours(
              s.journey.timeline[0].at,
              s.journey.timeline.find((e) => e.to === "settled")!.at,
            ),
          0,
        ) / closed.length
      : 0,
  };
}
export type Summary = ReturnType<typeof aggregate>;
export type Dashboard = {
  sellerFeedback: Record<string, SellerFeedback>;
  publicRatings: PublicRating[];
  portalNotes?: { seller: string; note: import("./ratings").PrivateNote }[];
  reviews: ReviewNote[];
  statement: {
    month: string;
    direct: boolean;
    benefit: number;
    saving: number;
    rate: number;
    total?: number;
    basis?: string;
    version?: string;
  }[];
  earnings: { month: string; count: number; benefit: number }[];
  version: number;
  demo: boolean;
  role: Role;
  asOf: string;
  people: { id: string; name: string }[];
  scope: string;
  agents: Agent[];
  groups: Group[];
  sales: Campaign[];
  summary: Summary;
  partners: (Group & { summary: Summary; policies?: string[] })[];
  relay: boolean;
  textOnly?: boolean;
  ai: boolean;
  snapshot?: string;
  canFreeze?: boolean;
};
