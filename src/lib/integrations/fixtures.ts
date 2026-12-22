import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { hash, now, type Models, type Order } from "./state";
import { sampleJourney } from "@/lib/seller-journey";

export const journeyId = sampleJourney.id;
export const types = {
  form_6: "Form 6 appointment",
  conjunction: "Conjunction agreement",
  marketing_approval: "Photography approval",
  sale_contract: "Contract of sale",
};
export const money = (value: number) =>
  new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    maximumFractionDigits: 0,
  }).format(value / 100);
const ink = rgb(0.09, 0.18, 0.14);
function ascii(value: string) {
  return value.normalize("NFKD").replace(/[^ -~]/g, "?");
}
// Stable bytes let the API compare a previewed revision to the exact document being sent.
export async function pdf(title: string, lines: string[]) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const write = (text: string, y: number, size = 11, color = ink) =>
    page.drawText(ascii(text), { x: 44, y, size, font, color });
  page.drawRectangle({ x: 0, y: 750, width: 595, height: 92, color: ink });
  write("Settled     /     INTEGRATION PREVIEW", 803, 13, rgb(1, 1, 1));
  write(
    "SYNTHETIC TEST ONLY   -   NO LEGAL OR MARKET VALUE",
    774,
    12,
    rgb(0.87, 0.94, 0.65),
  );
  write(title, 700, 22);
  let y = 657;
  for (const line of lines) {
    for (const part of ascii(line).match(/.{1,74}/g) ?? [""]) {
      if (y < 78) throw new Error("Preview too long");
      write(part, y);
      y -= 17;
    }
    y -= 6;
  }
  write(
    "Simulated data only. Do not rely on this document for any transaction.",
    39,
    10,
  );
  return Buffer.from(await doc.save());
}
export async function draft(purpose: Order["purpose"], quote: number) {
  const revision = purpose === "marketing_approval" ? quote : 1;
  const total = 44900 + (revision - 1) * 2500;
  const lines = [
    sampleJourney.propertyAddress,
    "Test seller: Jordan Lee",
    "Revision " + revision,
    purpose === "marketing_approval"
      ? "Photography and floor plan package including GST: " + money(total)
      : "Example workflow for one recipient. No transaction terms are created.",
    "This is a practice document for the test account only.",
    "Signature:      /sn1/",
  ];
  const bytes = await pdf(types[purpose], lines);
  const order: Order = {
    purpose,
    document: {
      documentId: purpose + "_" + revision,
      revision,
      sha256: hash(bytes),
    },
    templateVersionId: purpose + "_sample_v1",
    signers: [{ partyId: "seller_1", role: "seller", order: 1 }],
    ...(purpose === "marketing_approval"
      ? { quoteVersionId: "quote_" + revision, totalAudCents: total }
      : {}),
  };
  return { order, bytes, lines };
}
export const checkOrder: Models["CheckOrder"] = {
  partyId: "seller_1",
  side: "seller",
  entityKind: "individual",
  reportingEntityId: "agency_1",
  policyVersionId: "policy_3",
  authorityRecordId: "auth_5",
};
export const trackOrders: Models["TrackOrder"][] = [
  {
    source: "pexa",
    subscriberId: "sub_1",
    workspaceLinkId: "link_1",
    consentRecordId: "consent_1",
    contractId: "contract_2",
  },
  {
    source: "practitioner",
    practitionerPartyId: "lawyer_1",
    contractId: "contract_2",
  },
];
export function simulatedReport(
  r: Models["CmaPending"] | Models["PropertyPending"],
): Models["Report"] {
  const issuedAt = now(),
    asOf = issuedAt.slice(0, 10);
  const base = {
    version: r.version + 1,
    updatedAt: issuedAt,
    issuedAt,
    status: "ready" as const,
    delivery: "pdf" as const,
    attribution: "Archistar · simulated response",
    disclaimer: "Fictional example only. No property data has been retrieved.",
  };
  if (r.product === "cma")
    return {
      ...r,
      ...base,
      cma: {
        asOf,
        indicativeOnly: true,
        range: { lowAudCents: 82500000, highAudCents: 93500000 },
        sales: [795, 807, 816, 823, 834, 918, 925, 937, 945, 963].map(
          (price, i) => ({
            label: "Sample sale " + (i + 1),
            soldOn: new Date(Date.now() - (7 + i * 13) * 86400000)
              .toISOString()
              .slice(0, 10),
            priceAudCents: price * 100000,
            distanceMetres: 200 + i * 75,
            landM2: 540 + i * 11,
            yearBuilt: 1984 + i,
          }),
        ),
      },
    };
  const details = {
    planning: [
      ["Zoning", "Example low density residential zone."],
      [
        "Planning overlays",
        "An example character overlay would require review.",
      ],
    ],
    development: [
      ["Subdivision", "Check minimum frontage and lot size with the council."],
      ["Secondary dwelling", "Confirm site access, setbacks and services."],
    ],
    hazards: [
      ["Flooding", "Check the current flood map and council records."],
      ["Bushfire", "Request a site assessment if mapping is incomplete."],
    ],
  };
  return {
    ...r,
    ...base,
    facts: details[r.product].map(([topic, detail]) => ({
      topic,
      detail,
      source: "Simulated property record",
      asOf,
      finding: "unknown",
    })),
  };
}
export function reportFile(r: Models["CmaReady"] | Models["PropertyReady"]) {
  const lines = [
    r.addressLabel.slice(0, 145),
    r.attribution + " | " + r.issuedAt.slice(0, 10),
    r.disclaimer,
  ];
  if (r.product === "cma" && r.cma) {
    const range = r.cma.range;
    if (range)
      lines.push(
        "Illustrative range: " +
          money(range.lowAudCents) +
          " to " +
          money(range.highAudCents),
      );
    for (const x of r.cma.sales)
      lines.push(
        [
          x.label,
          x.soldOn,
          money(x.priceAudCents),
          x.distanceMetres + " m",
          x.landM2 + " m2",
        ].join("    "),
      );
  } else if (r.product !== "cma")
    for (const f of r.facts ?? []) lines.push(f.topic + ": " + f.detail);
  return pdf(
    r.product === "cma"
      ? "Comparative market analysis"
      : "Property report - " + r.product,
    lines,
  );
}
