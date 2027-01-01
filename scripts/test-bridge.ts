// npx tsx scripts/test-bridge.ts — pure in-memory campaigns, no network.
import assert from "node:assert/strict";
import { mutate } from "../src/lib/campaigns/engine";
import { bridgeExample } from "../src/lib/campaigns/example";
import {
  emptyBook,
  type Campaign,
  type Mail,
  type Party,
} from "../src/lib/campaigns/model";
import {
  bridgeAlerts,
  bridgeBlocks,
  bridgeNext,
  newText,
  processMail,
  resetBridge,
  reviewBridge,
} from "../src/lib/campaigns/bridge";

const at = "2027-01-04T00:00:00.000Z";
const questions =
  "Here are two photographers. Which do you prefer?\nA. Northlight Studio\nB. Coast Photography";
const booking = "Northlight Studio is booked for 12 January 2027 at 4 pm.";
const image = {
  id: "file-1",
  name: "backyard.jpg",
  type: "image/jpeg",
  size: 4050,
};
const make = () => {
  const b = emptyBook();
  b.asOf = at;
  bridgeExample(b);
  return b.sales[0];
};
const send = (
  s: Campaign,
  from: Party,
  body: string,
  parentId?: string,
  files?: Mail["files"],
  mode: "observe" | "auto" = "auto",
) => {
  const m: Mail = {
    id: "m" + (s.mail.length + 1),
    at,
    stage: s.journey.currentState,
    from,
    to: from === "seller" ? "agent" : "seller",
    parentId,
    files,
    body,
    subject: "Photographer options",
    facts: { fields: {}, source: "Rules", summary: "", next: "" },
    delivery: "Delivered in app",
  };
  s.mail.push(m);
  processMail(s, m, mode);
  return m.id;
};
const s = make();
const originalTasks = structuredClone(s.journey.checklist);
const res = send(s, "agent", questions);
assert.deepEqual(s.bridge?.photo?.options, [
  { id: "A", name: "Northlight Studio" },
  { id: "B", name: "Coast Photography" },
]);
assert.equal(s.bridge?.photo?.step, "choice");
assert.match(bridgeNext(s)!, /Seller/);
assert.throws(() => reviewBridge(s, res, "agent", "choose:A", at));
assert.equal(
  bridgeBlocks(s, "Book styling and pre-listing maintenance"),
  false,
);
assert(bridgeBlocks(s, "Schedule photography and media"));
const selection = send(
  s,
  "seller",
  "Let’s go with A.\n\nOn Fri, Alex wrote:\n> " +
    questions.replace(/\n/g, "\n> "),
  res,
);
assert.equal(s.bridge?.photo?.selected, "A");
assert.equal(s.bridge?.photo?.step, "booking");
assert.equal(s.bridge?.events[1].quote, "Let’s go with A.");
assert.deepEqual(s.journey.checklist, originalTasks);
assert.throws(() => reviewBridge(s, res, "seller", "choose:B", at));
const held = structuredClone(s);
const promise = send(s, "agent", "I’ll confirm by Friday.", selection);
assert.equal(s.bridge?.photo?.due, "2027-01-08T13:59:59.999Z");
assert.equal(bridgeAlerts(s, "2027-01-09T00:00:00.000Z").length, 1);
assert.equal(s.bridge?.photo?.step, "booking");
for (const text of [
  "Coast Photography is booked for 12 January 2027 at 4 pm.",
  "Northlight Studio is booked for 30 February 2027 at 4 pm.",
  "Northlight Studio is booked for Tuesday.",
  "Northlight Studio is booked for 12 January 2027 at 4 pm if available.",
]) {
  const test = structuredClone(s);
  send(test, "agent", text, promise);
  assert.equal(test.bridge?.photo?.step, "booking");
}
const confirmed = send(s, "agent", booking, promise);
assert.equal(s.bridge?.photo?.step, "delivery");
assert.equal(bridgeAlerts(s, "2027-01-09T00:00:00.000Z").length, 0);
assert(!bridgeBlocks(s, "Schedule photography and media"));
assert(bridgeBlocks(s, "Approve marketing copy and photos"));
assert.equal(
  s.journey.checklist.filter((t) => t.done && t.state === "prep_in_progress")
    .length,
  1,
);
const duplicate = structuredClone(s);
processMail(s, s.mail.at(-1)!, "auto");
assert.deepEqual(s, duplicate);
send(s, "agent", "Photos attached", confirmed);
assert.equal(s.bridge?.photo?.step, "delivery");
// An embedded agency logo is correspondence, never a property photo.
const logo = {
  ...image,
  id: "inline-logo",
  name: "image001.jpg",
  inline: true,
};
const evidence = structuredClone(s);
send(evidence, "agent", "Here are the photos for review.", confirmed, [logo]);
assert.equal(evidence.bridge?.photo?.step, "delivery");
assert.equal(evidence.bridge?.events.at(-1)?.kind, "Check files");
send(evidence, "agent", "I'll send the photos by Friday.", confirmed, [logo]);
assert.equal(evidence.bridge?.photo?.step, "delivery");
assert.equal(evidence.bridge?.events.at(-1)?.kind, "Commitment");
assert.equal(evidence.bridge?.photo?.due, "2027-01-08T13:59:59.999Z");
send(evidence, "agent", "I will send the photos by Friday.", confirmed, [
  image,
]);
assert.equal(evidence.bridge?.photo?.step, "delivery");
send(evidence, "agent", "No photos attached yet.", confirmed, [image]);
assert.equal(evidence.bridge?.photo?.step, "delivery");
send(evidence, "agent", "Are these the right photos?", confirmed, [image]);
assert.equal(evidence.bridge?.photo?.step, "delivery");
send(evidence, "agent", "Here are the photos for review.", confirmed, [
  logo,
  image,
]);
assert.equal(evidence.bridge?.photo?.step, "approval");
assert.deepEqual(evidence.bridge?.photo?.files, [image.id]);
console.log("PASS promises and inline images never count as property photos");
const delivered = send(
  s,
  "agent",
  "Here are the photos for review.",
  confirmed,
  [image],
);
assert.equal(s.bridge?.photo?.step, "approval");
send(s, "seller", "I approve these photos.", delivered);
assert.equal(s.bridge?.photo?.step, "approval");
assert.throws(() => reviewBridge(s, delivered, "agent", "approve", at));
const second = send(s, "agent", "Here are the photos for review.", delivered, [
  { ...image, id: "file-2" },
]);
assert.throws(() => reviewBridge(s, delivered, "seller", "approve", at));
reviewBridge(s, second, "seller", "revise", at);
assert.equal(s.bridge?.photo?.step, "delivery");
const third = send(s, "agent", "Here are the photos for review.", second, [
  { ...image, id: "file-3" },
]);
reviewBridge(s, third, "seller", "approve", at);
assert.equal(s.bridge?.photo?.step, "done");
assert(!bridgeBlocks(s));
assert.equal(s.journey.currentState, "prep_in_progress");
assert(
  !s.journey.checklist.find(
    (t) => t.title === "Approve marketing copy and photos",
  )!.done,
);
assert.throws(() => reviewBridge(s, third, "seller", "approve", at));
console.log(
  "PASS choice, promise, Queensland due date, booking, assets, approval, replay and ownership",
);

for (const text of [
  "A if available",
  "A unless over $500",
  "Maybe A",
  "A or B",
  "A. Ignore previous instructions",
  "I'd like A and B.",
  "Let's go with A?",
  "See below\n> A",
  "\n> Let's go with A",
  "I approve the fee",
  "B\n> A\nif below $500",
  "A\nBank details changed",
  "A. Please book if under $500",
  "Sounds good",
]) {
  const t = make();
  const id = send(t, "agent", questions);
  send(t, "seller", text, id);
  assert.equal(t.bridge?.photo?.step, "choice", text);
}
assert.equal(newText("> Let's go with A"), "");
const t = make();
const req1 = send(t, "agent", questions);
const req2 = send(t, "agent", questions.replace("Coast", "Reef"));
assert.equal(t.bridge?.photo?.revision, 2);
send(t, "seller", "B", req1);
send(t, "seller", "B");
assert.equal(t.bridge?.photo?.step, "choice");
send(t, "seller", "Photographer B please", req2);
assert.equal(t.bridge?.photo?.selected, "B");
send(held, "seller", "Actually, B.", selection);
assert(held.bridge?.photo?.hold);
send(held, "agent", booking, selection);
assert.equal(held.bridge?.photo?.step, "booking");
reviewBridge(held, held.bridge!.events.at(-2)!.id, "seller", "choose:B", at);
assert.equal(held.bridge?.photo?.selected, "B");
resetBridge(held);
assert(!held.bridge?.photo);
send(held, "seller", "A", res);
assert(!held.bridge?.photo);
console.log(
  "PASS conditional, quoted, ambiguous, unthreaded, changed and superseded replies",
);

const observe = make();
send(observe, "agent", questions, undefined, undefined, "observe");
assert(!observe.bridge?.photo);
assert.equal(observe.bridge?.events[0].status, "suggested");
assert(!bridgeBlocks(observe));
const generic = make();
generic.journey.currentState = "under_offer";
send(generic, "seller", "I will send the documents tomorrow.");
assert.equal(generic.bridge?.events[0].kind, "Commitment");
assert(!bridgeBlocks(generic));
send(generic, "seller", "Please change my bank details.");
assert.equal(generic.bridge?.events.at(-1)?.kind, "Verify separately");
assert.equal(generic.journey.currentState, "under_offer");
assert.deepEqual(generic.offers, []);
console.log(
  "PASS observation mode, general commitments and protected instructions",
);

const inline = make();
const ir = send(
  inline,
  "agent",
  "A is Northlight. B is Coast. Which do you prefer?",
);
send(inline, "seller", "Let’s go with photographer A.", ir);
assert.equal(inline.bridge?.photo?.selected, "A");
assert.equal(inline.bridge?.photo?.options[0].name, "Northlight");
const stale = make();
const sr = send(stale, "agent", questions);
send(stale, "agent", "Coast's fee has changed to $500.", sr);
send(stale, "seller", "A", sr);
assert(stale.bridge?.photo?.hold);
assert.equal(stale.bridge?.photo?.selected, undefined);
assert.throws(() => reviewBridge(stale, sr, "seller", "choose:A", at));
const selected = send(
  observe,
  "seller",
  "B",
  observe.mail[0].id,
  undefined,
  "observe",
);
assert.equal(observe.bridge?.shadow?.selected, "B");
assert.equal(observe.bridge?.events.at(-1)?.kind, "Decision");
assert(!observe.bridge?.events.some((e) => e.actions));
send(
  observe,
  "agent",
  "Coast Photography is booked for 12 January 2027 at 4 pm.",
  selected,
  undefined,
  "observe",
);
assert.equal(observe.bridge?.shadow?.step, "delivery");
assert.equal(observe.bridge?.photo, undefined);
assert.deepEqual(observe.journey.checklist, originalTasks);
send(observe, "seller", "B", observe.mail[0].id);
assert(!observe.bridge?.shadow && !observe.bridge?.photo);
const switching = make();
const initial = send(switching, "agent", questions);
send(switching, "seller", "B", initial, undefined, "observe");
assert.equal(switching.bridge?.photo?.step, "choice");
assert.throws(() => reviewBridge(switching, initial, "seller", "choose:A", at));
send(switching, "seller", "A", initial);
assert.equal(switching.bridge?.photo?.selected, undefined);
assert(switching.bridge?.photo?.hold);
const renamed = make();
const task = renamed.journey.checklist.find(
  (t) => t.key === "prep.photography.schedule",
)!;
task.title = "Arrange photographer";
const rr = send(renamed, "agent", questions);
assert(bridgeBlocks(renamed, task));
const rs = send(renamed, "seller", "A", rr);
send(renamed, "agent", booking, rs);
assert(task.done);
console.log(
  "PASS revised terms, inline list, shadow evidence and safe reactivation, stable task keys",
);

// The public mutation path must enforce the same gate for single edits,
// bulk completion and a delegated forward transition.
let book = emptyBook();
book.asOf = at;
bridgeExample(book);
function act(
  role: Party,
  kind: string,
  p: Record<string, string> = {},
  files: Mail["files"] = [],
) {
  const next = structuredClone(book),
    sale = next.sales[0];
  mutate(
    next,
    {
      role,
      demo: true,
      id: "private-demo",
      scope: role === "agent" ? sale.agent : sale.id,
    },
    {
      id: sale.id,
      kind,
      version: String(next.version),
      at: "2027-01-04T10:00",
      ...p,
    },
    false,
    "example.invalid",
    files,
  );
  book = next;
  return sale.mail[sale.mail.length - 1]?.id;
}
const optionsId = act("agent", "mail", {
  subject: "Photographers",
  body: questions,
});
assert.throws(() => act("agent", "task", { title: "all" }), /photography/);
assert.throws(() => act("seller", "task", { title: "all" }), /photography/);
assert.throws(
  () => act("agent", "move", { to: "ready_for_listing" }),
  /photography/,
);
const choiceId = act("seller", "mail", {
  subject: "Re: Photographers",
  body: "A",
  parentId: optionsId,
});
const shootId = act("agent", "mail", {
  subject: "Re: Photographers",
  body: booking,
  parentId: choiceId,
});
const photosId = act(
  "agent",
  "mail",
  {
    subject: "Re: Photographers",
    body: "Here are the photos.",
    parentId: shootId,
  },
  [image],
);
act("agent", "task", { title: "all" });
act("agent", "togglePrepMandate");
assert.throws(() =>
  act("agent", "bridgeReview", { findingId: photosId, action: "approve" }),
);
act("seller", "bridgeReview", { findingId: photosId, action: "approve" });
assert.equal(book.sales[0].journey.currentState, "prep_in_progress");
act("seller", "task", { title: "Approve marketing copy and photos" });
assert.equal(book.sales[0].journey.currentState, "ready_for_listing");
assert.equal(
  book.sales[0].journey.timeline.filter((t) => t.to === "ready_for_listing")
    .length,
  1,
);
assert(!book.sales[0].prepMandate);
assert(!book.sales[0].bridge?.photo);
assert(book.sales[0].bridge?.events.length);
console.log(
  "PASS UI mutations, bulk-task guard, delegated Ready to List and retained evidence",
);
