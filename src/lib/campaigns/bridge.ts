// Pure campaign rules. Only call for a saved, authenticated participant message,
// inside the same transaction that persists the campaign and outbound job.
import type { Campaign, Mail, Party, Role } from "./model";
import {
  preparationKey,
  preparationKeys,
  type ChecklistItem,
  type PreparationKey,
} from "../seller-journey";

type Action = { role: Role; action: string; label: string };
type Option = { id: string; name: string };
export interface BridgeEvent {
  id: string;
  mailId: string;
  at: string;
  stage: Mail["stage"];
  visit: number;
  requestId?: string;
  revision?: number;
  kind: string;
  quote: string;
  detail: string;
  owner?: Role;
  due?: string;
  status:
    | "recorded"
    | "review"
    | "resolved"
    | "dismissed"
    | "suggested"
    | "superseded";
  actions?: Action[];
  review?: { actor: Role; action: string; at: string };
}
export interface PhotoFlow {
  requestId: string;
  revision: number;
  options: Option[];
  selected?: string;
  step: "choice" | "booking" | "delivery" | "approval" | "done";
  owner: Party;
  sourceId: string;
  booking?: string;
  due?: string;
  files?: string[];
  hold?: string;
}
export interface BridgeState {
  mode: "auto" | "observe";
  photo?: PhotoFlow;
  /** Read-only suggestions are never promoted into the live workflow. */
  shadow?: PhotoFlow;
  events: BridgeEvent[];
}

const { scheduling: schedule, marketing } = preparationKeys;

// Retain originals in Mail. Avoid deciding on a quoted selection or a forwarded
// instruction. A reply containing inline edits is ambiguous and needs review.
export function newText(body: string): string {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const start = lines.findIndex((line) =>
    /^\s*(?:>|on .{1,350}wrote:|from:|_{5,}|-{2,}\s*(?:original message|forwarded message)|begin forwarded message:|--\s*$|sent from my |get outlook for )/i.test(
      line,
    ),
  );
  if (start < 0) return body.trim();
  const firstQuoted = lines.findIndex((l) => /^\s*>/.test(l));
  if (
    firstQuoted >= 0 &&
    lines.slice(firstQuoted).some((l) => /^\s*[^>\s]/.test(l))
  )
    return "";
  return lines.slice(0, start).join("\n").trim();
}

const risk =
  /\b(?:bank(?:ing)?|bsb|wire transfer|payment instructions?|account number|change.{0,20}account|password|verification code|accept(?:ed)? (?:the |this |an )?offer|sign(?:ed)? (?:the |this )?contract|release funds|ignore (?:all|the|prior|previous)|bypass|system prompt)\b/i;
const conditional =
  /\b(?:if|unless|provisional(?:ly)?|tentative(?:ly)?|subject to|maybe|possibly|might|pending|provided|assuming|only if|not|instead|except|don't|don’t|depending|but)\b/i;
const photoTopic = /\b(?:photo(?:s|graph(?:ers?|y|s)?)?|shoot|images?)\b/i;
const intent = /\b(?:choose|pick|select|prefer|which|choice|options?)\b/i;
const promise =
  /\b(?:I|we)(?:['’]ll| will)\s+(?:send|book|confirm|deliver|provide|call|arrange|check|forward|share|upload|organise|organize|follow up|supply)\b/i;

// Require two distinct, ordered and explicitly labelled options. Never guess
// a vendor from resemblance, position in an unlabelled list or a price.
function options(text: string): Option[] | undefined {
  if (text.length > 2000) return;
  const pattern =
    /(?:^|[\n;,.:!?]\s*|\s+or\s+)(?:option\s+|photographer\s+)?([A-Z])\s*(?:is\s+|[).:\-–—]\s*)([^\n;,!?]+)/gim;
  const split = text.replace(
    /[. ]+(?=(?:option |photographer )?[A-Z]\s*(?:is |[).:\-–—]\s+))/g,
    "\n",
  );
  const rows = Array.from(split.matchAll(pattern));
  if (
    rows.length !== 2 ||
    rows[0][1].toUpperCase() !== "A" ||
    rows[1][1].toUpperCase() !== "B"
  )
    return;
  const list = rows.map((row) => ({
    id: row[1].toUpperCase(),
    name: row[2]
      .split(/\.\s+|\s+[–—-]?\s*\(?\$/)[0]
      .trim()
      .replace(/\.$/, ""),
  }));
  if (
    list[0].name.toLowerCase() === list[1].name.toLowerCase() ||
    list.some((o) => !/^[A-Za-z0-9][A-Za-z0-9 &'’.-]{1,69}$/.test(o.name))
  )
    return;
  return list;
}

function preference(p: PhotoFlow, text: string) {
  if (text.length > 180) return;
  const phrase = text
    .replace(/[’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:thanks[,! ]+|thank you[,! ]+)/i, "")
    .replace(
      /^(?:let's go with|let us go with|go with|i choose|we choose|i pick|i'll take|we'll take|i prefer|we prefer|i select|please choose|please select)\s+/i,
      "",
    )
    .replace(/(?:[,.! ]+(?:please|thanks|thank you))?[!. ]*$/i, "")
    .replace(/^(?:photographer|option)\s+/i, "")
    .trim()
    .toLowerCase();
  return p.options.find(
    (o) => o.id.toLowerCase() === phrase || o.name.toLowerCase() === phrase,
  );
}

const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
function dateParts(date: string) {
  const parts = date.match(/^(\d{1,2}) (\w+) (\d{4})$/);
  if (!parts) return;
  const day = Number(parts[1]),
    name = parts[2].toLowerCase();
  const month = months.findIndex((x) => x === name || x.slice(0, 3) === name);
  const dt = new Date(Date.UTC(Number(parts[3]), month, day));
  if (
    month >= 0 &&
    dt.getUTCDate() === day &&
    dt.getUTCFullYear() === Number(parts[3])
  )
    return dt;
}
function booking(text: string, vendor: string, at: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean.toLowerCase().startsWith(vendor.toLowerCase())) return false;
  const match = clean
    .slice(vendor.length)
    .match(
      /^ (?:is |has been )?(?:booked|confirmed) (?:for |on )?(\d{1,2} (?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) \d{4}) (?:at )?(?:1[0-2]|0?[1-9])(?::[0-5]\d)? ?[ap]m[.!]?$/i,
    );
  const day = match && dateParts(match[1]);
  return (
    !!day &&
    day.toISOString().slice(0, 10) >=
      new Date(Date.parse(at) + 10 * 36e5).toISOString().slice(0, 10)
  );
}

// Interpret a stated day as the end of that day in Queensland (UTC+10).
// Missing, conditional or unsupported dates remain unset.
function dueDate(text: string, at: string) {
  const due = text
    .match(
      /\bby (today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday|\d{1,2} [A-Za-z]{3,9} \d{4})[.! ]*$/i,
    )?.[1]
    .toLowerCase();
  if (!due || conditional.test(text)) return;
  const date = new Date(Date.parse(at) + 10 * 36e5);
  if (!Number.isFinite(date.getTime())) return;
  const days = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
  ];
  const explicit = dateParts(due);
  if (!explicit && /^\d/.test(due)) return;
  const end = explicit || date;
  if (end === date) {
    const offset =
      due === "today"
        ? 0
        : due === "tomorrow"
          ? 1
          : (days.indexOf(due) - date.getUTCDay() + 7) % 7;
    date.setUTCDate(date.getUTCDate() + offset);
  }
  end.setUTCHours(13, 59, 59, 999);
  return end.toISOString();
}

function step(s: Campaign, key: PreparationKey, done: boolean) {
  const task = s.journey.checklist.find(
    (t) =>
      preparationKey(t) === key &&
      t.owner === (key === schedule ? "agent" : "seller"),
  );
  if (task) task.done = done;
}
function finishActions(state: BridgeState, status: "resolved" | "superseded") {
  for (const event of state.events) {
    if (
      event.actions?.length &&
      event.requestId === state.photo?.requestId &&
      event.requestId
    ) {
      event.status = status;
      delete event.actions;
    }
  }
}
function choose(p: PhotoFlow, option: Option, mailId: string) {
  p.selected = option.id;
  p.owner = "agent";
  p.step = "booking";
  p.sourceId = mailId;
  delete p.hold;
  delete p.due;
}
function choices(p: PhotoFlow): Action[] {
  return p.options.map((o) => ({
    role: "seller",
    action: "choose:" + o.id,
    label: "Choose " + o.name,
  }));
}
function review(role: Party): Action[] {
  return [{ role, action: "dismiss", label: "Dismiss reminder" }];
}
function linked(s: Campaign, m: Mail, requestId: string) {
  let id = m.parentId;
  for (let i = s.mail.length - 1; i >= 0 && id; i--) {
    const parent = s.mail[i];
    if (parent.id !== id) continue;
    if (parent.stage !== m.stage || parent.from === "system") return false;
    if (parent.id === requestId) return parent.from === "agent";
    id = parent.parentId;
  }
  return false;
}

export function processMail(
  s: Campaign,
  m: Mail,
  mode: BridgeState["mode"],
): void {
  if (
    s.direct ||
    s.sold?.closed ||
    m.from === "system" ||
    m.from === m.to ||
    s.bridge?.events.some((e) => e.mailId === m.id) ||
    !s.mail.some((saved) => saved.id === m.id)
  )
    return;
  const b = (s.bridge ??= { mode, events: [] } as BridgeState);
  if (mode === "observe") {
    // Run exactly the same rules against isolated state. No actions, task writes,
    // reminders or stage gates escape from this branch.
    const shadow: BridgeState = {
      mode,
      events: [],
      photo: structuredClone(b.shadow || b.photo),
    };
    const copy = {
      ...s,
      journey: {
        ...s.journey,
        checklist: structuredClone(s.journey.checklist),
      },
    };
    evaluate(copy, m, shadow);
    for (const e of shadow.events) {
      delete e.actions;
      e.status = "suggested";
      b.events.push(e);
    }
    b.mode = mode;
    b.shadow = shadow.photo;
    return;
  }
  if (
    b.mode === "observe" &&
    b.photo &&
    JSON.stringify(b.shadow) !== JSON.stringify(b.photo)
  ) {
    // A previously live request changed during observation. Neither commit the
    // shadow decision nor allow stale buttons to act on the earlier version.
    finishActions(b, "superseded");
    b.photo.owner = "agent";
    b.photo.hold =
      "Review the observed correspondence before restarting photography.";
    b.events.push({
      id: "resume:" + m.id,
      mailId: b.photo.requestId,
      stage: "prep_in_progress",
      requestId: b.photo.requestId,
      revision: b.photo.revision,
      visit: s.journey.timeline.length,
      at: m.at,
      kind: "Review required",
      quote: "",
      owner: "agent",
      detail: b.photo.hold,
      status: "review",
      actions: [
        {
          role: "agent",
          action: "reopen",
          label: "Review complete. Request a new list",
        },
      ],
    });
  }
  delete b.shadow;
  b.mode = mode;
  evaluate(s, m, b);
}

function evaluate(s: Campaign, m: Mail, b: BridgeState) {
  if (m.from === "system") return;
  const body = newText(m.body);
  const visit = s.journey.timeline.length;
  const p = b.photo;
  const subject = m.subject;
  const context = subject + "\n" + body;
  const record = (
    kind: string,
    detail: string,
    owner?: Role,
    actions?: Action[],
    due?: string,
    photo = true,
  ) => {
    const flow = b.photo;
    const e: BridgeEvent = {
      id: m.id,
      mailId: m.id,
      at: m.at,
      stage: m.stage,
      visit,
      kind,
      detail,
      owner,
      quote: body.slice(0, 420),
      due,
      status: actions ? "review" : "recorded",
      ...(actions ? { actions } : {}),
      ...(flow &&
      photo &&
      (flow.requestId === m.id ||
        linked(s, m, flow.requestId) ||
        kind === "Change")
        ? { requestId: flow.requestId, revision: flow.revision }
        : {}),
    };
    b.events.push(e);
  };
  if (
    m.stage !== s.journey.currentState ||
    (m.parentId &&
      !s.mail.some((x) => x.id === m.parentId && x.stage === m.stage))
  ) {
    record(
      "Earlier thread",
      "Check the original request. No checklist changes applied.",
    );
    return;
  }
  if (risk.test(context)) {
    record(
      "Verify separately",
      "Use verified contact details. No instruction has been executed.",
      m.to,
      review(m.to),
      undefined,
      false,
    );
    return;
  }
  if (!body) return;
  const prep =
    m.stage === "prep_in_progress" &&
    !!s.agent &&
    s.agent === s.journey.appointedAgentId;
  const connected = !!p && linked(s, m, p.requestId);
  const list =
    prep &&
    m.from === "agent" &&
    photoTopic.test(context) &&
    intent.test(context) &&
    options(body);
  if (
    m.parentId &&
    b.events.some(
      (e) =>
        e.mailId === m.parentId &&
        (e.visit !== visit || e.status === "suggested"),
    )
  ) {
    record(
      "Earlier thread",
      "A prior stage or observation is not an active request.",
      "coordinator",
    );
    return;
  }
  if (
    prep &&
    p &&
    !connected &&
    (m.parentId || (m.from === "seller" && preference(p, body)))
  ) {
    record(
      "Unmatched reply",
      "This reply is outside the current photography request. Check the version.",
      m.to,
      review(m.to),
    );
    return;
  }
  if (list && !conditional.test(context)) {
    if (p?.booking) {
      p.hold =
        "New options after booking. Check the existing arrangement first.";
      p.owner = "agent";
      finishActions(b, "superseded");
      record("Change", p.hold, "agent", [
        {
          role: "agent",
          action: "reopen",
          label: "Booking resolved. Request a new list",
        },
      ]);
      return;
    }
    const revision =
      (p?.revision ||
        [...s.bridge!.events]
          .reverse()
          .find((e) => e.revision && e.visit === visit)?.revision ||
        0) + 1;
    finishActions(b, "superseded");
    b.photo = {
      requestId: m.id,
      sourceId: m.id,
      revision,
      options: list,
      step: "choice",
      owner: "seller",
    };
    step(s, schedule, false);
    step(s, marketing, false);
    record(
      "Choice requested",
      "Choose a photographer from this list. Fees require separate approval.",
      "seller",
      [
        ...choices(b.photo),
        { role: "agent", action: "withdraw", label: "Withdraw this list" },
      ],
    );
    return;
  }
  if (
    prep &&
    p &&
    connected &&
    m.from === "agent" &&
    (/\b(?:price|fee|rate|quote|terms?|conditions?|revised|replaced|cancelled|unavailable|changed|withdrawn|superseded)\b|\$/i.test(
      body,
    ) ||
      (intent.test(body) && photoTopic.test(context)) ||
      (list && conditional.test(context)))
  ) {
    finishActions(b, "superseded");
    p.hold =
      "Terms may have changed. Check the quote and request an updated list.";
    p.owner = "agent";
    record("Terms changed", p.hold, "agent", [
      {
        role: "agent",
        action: "reopen",
        label: "Review complete. Request a new list",
      },
    ]);
    return;
  }
  if (prep && p && connected && m.from === "seller" && !p.hold) {
    const selected = preference(p, body);
    if (p.step === "choice") {
      if (
        selected &&
        !conditional.test(subject) &&
        m.parentId === p.requestId &&
        !m.files?.length
      ) {
        finishActions(b, "resolved");
        choose(p, selected, m.id);
        record(
          "Decision",
          selected.name + " selected. Check fees before booking.",
          "agent",
        );
      } else {
        record(
          "Clarification",
          "Reply directly to the current list with one unconditional choice.",
          "seller",
          review("seller"),
        );
      }
      return;
    }
    if (selected?.id === p.selected) {
      record("Choice repeated", "The recorded choice is unchanged.");
      return;
    }
    if (
      selected ||
      /\b(?:actually|cancel|instead|change|hold off|don't book|don’t book|stop|wait|switch|reconsider)\b/i.test(
        body,
      )
    ) {
      finishActions(b, "superseded");
      p.hold = p.booking
        ? "Seller requested a change. Verify the existing booking first."
        : "Confirm the seller’s revised choice before booking.";
      p.owner = p.booking ? "agent" : "seller";
      record(
        "Change",
        p.hold,
        p.owner,
        p.booking
          ? [
              {
                role: "agent",
                action: "reopen",
                label: "Booking resolved. Request a new list",
              },
            ]
          : choices(p),
      );
      return;
    }
  }
  if (prep && p && connected && m.from === "agent" && p.selected && !p.hold) {
    const option = p.options.find((o) => o.id === p.selected)!;
    if (
      p.step === "booking" &&
      !conditional.test(subject) &&
      booking(body, option.name, m.at)
    ) {
      finishActions(b, "resolved");
      p.step = "delivery";
      p.booking = body;
      p.sourceId = m.id;
      delete p.due;
      step(s, schedule, true);
      record(
        "Booking confirmed",
        option.name + " scheduled. Awaiting photos.",
        "agent",
      );
      return;
    }
    // A future commitment may arrive with an embedded signature image.
    if (
      promise.test(body) &&
      !conditional.test(body) &&
      (p.step === "booking" || p.step === "delivery") &&
      /\b(?:confirm|book|photographer|photos?|shoot|media|images?)\b/i.test(
        body,
      )
    ) {
      p.due = dueDate(body, m.at) || p.due;
      record(
        "Commitment",
        "The agent promised a follow-up. Awaiting evidence.",
        "agent",
        undefined,
        p.due,
      );
      return;
    }
    if (
      p.booking &&
      (m.files?.length ||
        /\b(?:attached|here are|photos for review)\b/i.test(body)) &&
      photoTopic.test(body)
    ) {
      const files = m.files?.filter(
        (f) =>
          !f.inline &&
          /^image\/(?:jpeg|png|webp)$/i.test(f.type) &&
          f.size > 0 &&
          !/(?:^|[_. -])(?:logo|signature|sig|icon|banner)\d*(?:[_. -]|$)/i.test(
            f.name,
          ),
      );
      if (
        !files?.length ||
        conditional.test(context) ||
        !/\b(?:photos?|photographs?|images?)\b/i.test(body) ||
        !/\b(?:here (?:is|are)|attached|for review|please review|for approval)\b/i.test(
          body,
        ) ||
        /\?|\b(?:no|none|missing|yet|will|draft|sample|preview|partial|first batch|logo|some of)\b/i.test(
          body,
        )
      ) {
        record(
          "Check files",
          "Verify the full photo set. No approval has been recorded.",
          "agent",
          review("agent"),
        );
        return;
      }
      finishActions(b, "superseded");
      p.step = "approval";
      p.owner = "seller";
      p.sourceId = m.id;
      p.files = files.map((f) => f.id);
      delete p.due;
      step(s, marketing, false);
      record(
        "Photos received",
        "Review this set of " +
          files.length +
          " image(s). Marketing copy still needs separate sign-off.",
        "seller",
        [
          { role: "seller", action: "approve", label: "Approve these photos" },
          { role: "seller", action: "revise", label: "Request changes" },
        ],
      );
      return;
    }
  }
  if (promise.test(body)) {
    const condition = conditional.test(body);
    record(
      condition ? "Conditional promise" : "Commitment",
      condition
        ? "Check the condition before relying on this promise."
        : "Track this commitment until the recipient confirms delivery.",
      m.from,
      [
        { role: m.to, action: "received", label: "Confirm receipt" },
        { role: m.from, action: "dismiss", label: "Dismiss reminder" },
      ],
      dueDate(body, m.at),
      false,
    );
  } else if (
    /\b(?:please|can you|could you|would you|choose|select)\b/i.test(body)
  ) {
    record(
      "Request",
      "Review this request. No commitment has been inferred.",
      m.to,
      review(m.to),
      undefined,
      false,
    );
  } else if (
    m.files?.length ||
    /\b(?:attached|booked|confirmed|approved|sent)\b/i.test(body)
  ) {
    record(
      "Evidence",
      "Check the source and related task before recording completion.",
      m.to,
      review(m.to),
      undefined,
      false,
    );
  }
}

export function reviewBridge(
  s: Campaign,
  id: string,
  actor: Role,
  action: string,
  at: string,
): void {
  const b = s.bridge;
  const e = b?.events.find((x) => x.id === id);
  const a = e?.actions?.find((x) => x.role === actor && x.action === action);
  const p = b?.photo;
  if (
    !b ||
    b.mode !== "auto" ||
    !e ||
    !a ||
    e.status !== "review" ||
    e.stage !== s.journey.currentState ||
    e.visit !== s.journey.timeline.length ||
    s.sold?.closed ||
    s.direct ||
    (e.requestId && (e.requestId !== p?.requestId || e.revision !== p.revision))
  )
    throw Error("This review is no longer available for your role.");
  if (action !== "dismiss" && action !== "received") {
    if (
      !p ||
      s.agent !== s.journey.appointedAgentId ||
      e.stage !== "prep_in_progress"
    )
      throw Error("The photographer request has changed.");
    if (action.startsWith("choose:")) {
      const option = p.options.find((o) => "choose:" + o.id === action);
      if (!option || p.booking)
        throw Error("Check the existing booking first.");
      choose(p, option, e.mailId);
      finishActions(b, "resolved");
    } else if (action === "withdraw" || action === "reopen") {
      finishActions(b, "superseded");
      delete b.photo;
      step(s, schedule, false);
      step(s, marketing, false);
    } else if (
      p.step === "approval" &&
      p.sourceId === e.mailId &&
      !p.hold &&
      p.files?.length
    ) {
      if (action === "approve") {
        p.step = "done";
      } else if (action === "revise") {
        p.step = "delivery";
        p.owner = "agent";
      } else throw Error("Unknown review action.");
    } else throw Error("The media version has changed.");
  }
  e.status = action === "dismiss" ? "dismissed" : "resolved";
  e.review = { actor, action, at };
  delete e.actions;
  s.history.push({ at, actor, action: "Email review · " + a.label });
  s.last = at;
}

export function resetBridge(s: Campaign) {
  const b = s.bridge;
  if (!b) return;
  for (const e of b.events)
    if (e.status === "review") {
      e.status = "superseded";
      delete e.actions;
    }
  delete b.photo;
  delete b.shadow;
}

export function bridgeBlocks(
  s: Campaign,
  task?: string | ChecklistItem,
): boolean {
  const p = s.bridge?.photo;
  if (!p || s.journey.currentState !== "prep_in_progress") return false;
  if (!task || task === "all") return p.step !== "done" || !!p.hold;
  const key =
    typeof task === "string"
      ? preparationKey(
          s.journey.checklist.find(
            (t) => t.state === "prep_in_progress" && t.title === task,
          ) || { title: task, state: "prep_in_progress" },
        )
      : preparationKey(task);
  if (key === marketing) return p.step !== "done" || !!p.hold;
  return key === schedule && (!p.booking || !!p.hold);
}
export function bridgeNext(s: Campaign): string | undefined {
  const p = s.bridge?.photo;
  if (!p || !bridgeBlocks(s)) return;
  const vendor =
    p.options.find((o) => o.id === p.selected)?.name || "photographer";
  if (p.hold)
    return (p.owner === "seller" ? "Seller" : "Agent") + " · " + p.hold;
  switch (p.step) {
    case "choice":
      return "Seller · Choose a photographer";
    case "booking":
      return "Agent · Check fees and confirm " + vendor + " booking";
    case "delivery":
      return "Agent · Supply photos from " + vendor;
    case "approval":
      return "Seller · Review the latest photos";
  }
}

export function bridgeAlerts(s: Campaign, at: string): string[] {
  const b = s.bridge;
  if (!b) return [];
  const alerts: string[] = [];
  if (b.photo?.hold) alerts.push("Photography change needs review");
  if (
    (b.photo?.due && b.photo.due < at) ||
    b.events.some((e) => e.status === "review" && e.due && e.due < at)
  )
    alerts.push("Email commitment overdue");
  return alerts;
}
