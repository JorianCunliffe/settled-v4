"use client";
import { useState, useEffect } from "react";
import QRCode from "qrcode";
import Image from "next/image";
import { api, data, when, type Row } from "@/components/buying/Members";
import s from "@/components/buying/member.module.scss";

const fields: Record<string, string> = {
  "Approve host":
    "name revision approval categories brand from until areas owner audience copy limit stop providerReview reason",
  "Create group": "category spec area from to terms hosts reason",
  "Issue link": "channel until",
  "Issue proof": "until",
  "Review membership": "until review evidence",
  "Written bid":
    "supplier name contact checks evidence includes excludes tax travel installation price extra until slots cancel honour address",
  Comparison: "price asOf expires evidence delivered available",
  Publish: "bid reason approval allocation terms closes",
  Pause: "reason",
  Close: "reason",
  "Job event": "order event kind proof units amount occurred",
  "Assign case": "case owner remedy due status",
};
const dates = ["from", "to", "until", "closes", "asOf", "occurred", "due"],
  numbers = [
    "revision",
    "tax",
    "travel",
    "installation",
    "price",
    "limit",
    "extra",
    "units",
    "amount",
  ],
  flags = ["honour", "address", "delivered", "available"];
const labels: Record<string, string> = {
  slots:
    "Available times, one per line (slot ID, ISO date with timezone, units)",
  honour: "Supplier guarantees every accepted price",
  address: "Service address needed",
  delivered: "All compulsory costs included",
  available: "Eligibility and availability checked",
  revision: "Current host revision (0 to create)",
  hosts: "Approved host IDs, comma separated",
  review: "Review case ID",
  approval: "Approval reference",
  providerReview: "Provider clearance",
  areas: "Approved postcodes, comma separated",
  categories: "Categories, comma separated",
  price: "All-in price per unit (cents)",
  extra: "Other mandatory charges (must be zero)",
};
export default function Operations() {
  const [host, H] = useState(""),
    [pool, P] = useState(""),
    [group, G] = useState<Row>(),
    [mode, M] = useState("Issue link"),
    [status, S] = useState(""),
    [qr, Q] = useState(""),
    [filter, F] = useState(""),
    [busy, B] = useState(false),
    [hosts, list] = useState<Row[]>([]);
  useEffect(() => {
    api("hosts")
      .then(list)
      .catch((e) => S(e.message));
  }, []);
  async function load() {
    try {
      G(await api("pools/" + pool));
    } catch (e) {
      S(String(e));
    }
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    const d = data(e);
    Q("");
    B(true);
    S("");
    try {
      const b: Row = { ...d };
      for (const k of fields[mode].split(" ")) {
        if (flags.includes(k)) b[k] = !!b[k];
        if (dates.includes(k))
          b[k] = new Date(d[k] + ":00+10:00").toISOString();
        if (numbers.includes(k)) b[k] = +d[k];
        if (["areas", "categories", "hosts"].includes(k))
          b[k] = d[k].split(",").map((x) => x.trim());
      }
      const code = crypto.randomUUID(),
        base = "pools/" + pool + "/";
      let r: Row;
      if (mode === "Approve host")
        r = await api("hosts", {
          host,
          name: d.name,
          state: "active",
          agreement: b,
          revision: b.revision,
          reason: b.reason,
        });
      else if (mode === "Create group")
        r = await api("pools", { id: pool, ...b });
      else if (mode === "Issue link") {
        await api("placements", { ...b, host, pool, code });
        const url = location.origin + "/join/" + code;
        Q(await QRCode.toDataURL(url));
        S(url);
        return;
      } else if (mode === "Issue proof" || mode === "Review membership") {
        await api("proofs", { host, ...b, code });
        S("Single use · " + code);
        return;
      } else if (mode === "Assign case")
        r = await api("resolve", { ...b, id: b.case });
      else if (mode === "Job event")
        r = await api("orders/" + b.order + "/events", b);
      else {
        if (!group || group.id !== pool)
          throw Error("Load the selected group first.");
        if (mode === "Written bid")
          r = await api(base + "bids", {
            ...b,
            spec: group.spec,
            area: group.area,
            slots: d.slots.split("\n").map((x) => {
              const [id, starts, n] = x.split(",");
              return { id, starts, units: +n };
            }),
          });
        else if (mode === "Comparison")
          r = await api(base + "baseline", {
            ...b,
            spec: group.spec,
            host: host || undefined,
          });
        else if (mode === "Publish")
          r = await api(base + "publish", { ...b, revision: group.revision });
        else
          r = await api(base + "state", {
            state: mode === "Pause" ? "paused" : "closed",
            ...b,
          });
      }
      S("Recorded · " + (r.id || r.revision || r.state));
      if (pool && mode !== "Approve host") await load();
    } catch (e) {
      S(String(e));
    } finally {
      B(false);
    }
  }
  return (
    <main className={s.page}>
      <small>Settled · Operations</small>
      <h1>Group buying</h1>
      <p>
        Use approved evidence references only. All amounts are AUD cents. Times
        use Queensland local time.
      </p>
      <label>
        Host ID
        <input list="hosts" value={host} onChange={(e) => H(e.target.value)} />
      </label>
      <datalist id="hosts">
        {hosts.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name} · {h.state} v{h.revision}
          </option>
        ))}
      </datalist>
      <label>
        Group ID
        <input
          value={pool}
          onChange={(e) => {
            P(e.target.value);
            G(undefined);
          }}
        />
      </label>
      <button onClick={load}>Load group</button>
      <div role="status">{status}</div>
      {qr && (
        <Image
          src={qr}
          alt="Invitation QR"
          width={240}
          height={240}
          unoptimized
        />
      )}
      {group && (
        <section>
          <small>
            {group.state} · v{group.revision}
          </small>
          <h2>
            {group.spec} · {group.area}
          </h2>
          <p>
            {group.demand.homes} households · {group.demand.units} units
          </p>
          <label>
            Filter supplier, job, deadline or issue
            <input value={filter} onChange={(e) => F(e.target.value)} />
          </label>
          {[...group.bids, ...group.orders, ...group.cases]
            .filter((r) => JSON.stringify(r).includes(filter))
            .map((r) => (
              <details key={r.id}>
                <summary>
                  {r.supplier || r.kind || r.state} · {r.id}{" "}
                  {r.deadline && when(r.deadline)}
                </summary>
                {Object.entries({ ...r, ...r.terms })
                  .filter(([k]) => k !== "terms")
                  .map(([k, v]) => (
                    <p key={k}>
                      {k} ·{" "}
                      {typeof v === "object" ? JSON.stringify(v) : String(v)}
                    </p>
                  ))}
              </details>
            ))}
        </section>
      )}
      <section>
        <label>
          Action
          <select
            value={mode}
            onChange={(e) => {
              M(e.target.value);
              S("");
              Q("");
            }}
          >
            {Object.keys(fields).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <form key={mode} onSubmit={submit}>
          {fields[mode].split(" ").map((k) => (
            <label key={k}>
              {labels[k] || k}
              {k === "slots" ? (
                <textarea required name={k} />
              ) : ["kind", "status"].includes(k) ? (
                <select name={k}>
                  {(k === "kind"
                    ? [
                        "ack",
                        "payment",
                        "completion",
                        "refund",
                        "failure",
                        "bounce",
                        "dispute",
                        "reminder",
                      ]
                    : ["open", "resolved"]
                  ).map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              ) : (
                <input
                  name={k}
                  required={k !== "address"}
                  type={
                    dates.includes(k)
                      ? "datetime-local"
                      : numbers.includes(k)
                        ? "number"
                        : flags.includes(k)
                          ? "checkbox"
                          : "text"
                  }
                />
              )}
            </label>
          ))}
          <button disabled={busy}>{mode}</button>
        </form>
      </section>
    </main>
  );
}
