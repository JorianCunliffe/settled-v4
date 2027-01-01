import { randomUUID } from "node:crypto";
import { buildDemoJourney, journeyStates } from "../seller-journey";
import type { Book, Campaign } from "./model";

// Called only for an authenticated, private demo. Never seed a real mailbox.
export function bridgeExample(book: Book): string {
  const prior = book.sales.find((s) => s.bridgeExample);
  if (prior) return prior.id;
  const id = randomUUID(),
    agent = randomUUID();
  const at = new Date(
    Math.floor(Date.parse(book.asOf || new Date().toISOString()) / 60000) *
      60000,
  ).toISOString();
  const j = buildDemoJourney("prep_in_progress");
  const name = "Alex Harper";
  Object.assign(j, {
    id,
    sellerName: "Sam Taylor",
    propertyAddress: "8 Example Crescent, Cairns QLD 4870",
    appointedAgentId: agent,
    agentCandidates: [
      {
        id: agent,
        name,
        suburb: "Cairns",
        specialty: "Residential sales",
        rating: 5,
      },
    ],
    documents: [],
  });
  j.timeline = j.timeline.map((x, i) => ({
    ...x,
    at: new Date(
      Date.parse(at) - (j.timeline.length - i) * 86400000,
    ).toISOString(),
    note:
      x.to === "agent_appointed"
        ? "Sam appointed Alex."
        : "Sale preparation example",
  }));
  j.checklist = j.checklist.map((t) => ({
    ...t,
    done: journeyStates.indexOf(t.state) < 3,
  }));
  const sale: Campaign = {
    id,
    agent,
    bridgeExample: true,
    sellerId: randomUUID(),
    org: "",
    verified: false,
    member: "",
    reports: 0,
    journey: j,
    contact: "sam@example.invalid",
    aliases: {
      seller: "sam." + id.slice(0, 8) + "@demo.settled360.invalid",
      agent: "alex." + id.slice(0, 8) + "@demo.settled360.invalid",
    },
    description: "Private photography example",
    last: at,
    note: "",
    history: [],
    mail: [],
    stats: [],
    opens: [],
    offers: [],
  };
  book.agents.push({
    id: agent,
    name,
    agency: "Example Realty",
    suburb: "Cairns",
    specialty: "Residential sales",
    email: "alex@example.invalid",
    phone: "",
    userId: randomUUID(),
  });
  book.sales.push(sale);
  book.version++;
  book.asOf = at;
  return id;
}
