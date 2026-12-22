"use client";
import { useEffect, useState } from "react";
import { api, request, money, date, useBusy, type M } from "./client";
import s from "./Services.module.scss";
const names = {
  cma: "Market analysis (CMA)",
  planning: "Planning & zoning",
  development: "Development potential",
  hazards: "Property hazards",
};
type Product = keyof typeof names;
const example = {
  streetAddress: "38 Cintra Road",
  suburb: "Bowen Hills",
  state: "QLD",
  postcode: "4006",
};
export default function Reports() {
  const [address, setAddress] = useState(example);
  const [matches, setMatches] = useState<M["Match"][] | null>(null);
  const [selected, setSelected] = useState<M["Match"]>();
  const [history, setHistory] = useState<M["ReportHistory"]>({ reports: [] });
  const [view, setView] = useState<M["Report"]>();
  const { run, error, busy } = useBusy();
  useEffect(() => {
    void request<M["ReportHistory"]>("/reports")
      .then(setHistory)
      .catch(
        (e) =>
          void run(async () => {
            throw e;
          }),
      );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function field(k: keyof typeof example) {
    return {
      value: address[k],
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
      ) => {
        setAddress({ ...address, [k]: e.target.value });
        setMatches(null);
        setSelected(undefined);
        setView(undefined);
      },
    };
  }
  function order(product: Product) {
    if (!selected) return;
    void run(async () => {
      const propertyId = selected.propertyId;
      const pending = await request<M["Report"]>(
        product === "cma" ? "/reports/cma" : "/reports/property",
        product === "cma" ? { propertyId } : { propertyId, product },
      );
      setView(await request("/reports/" + pending.id));
      setHistory(await request("/reports"));
    });
  }
  return (
    <>
      <section className={s.intro}>
        <span>Property research</span>
        <h1>
          Property <em>reports</em>
        </h1>
        <p>
          Explore an address before you buy or sell. Every signed-in account can
          request a market analysis.
        </p>
      </section>
      <div className={s.layout}>
        <aside>
          <form
            className={s.card}
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                setView(undefined);
                setSelected(undefined);
                const result = await request<M["Matches"]>(
                  "/properties/resolve",
                  address,
                );
                setMatches(result.matches);
                if (result.matches.length === 1) setSelected(result.matches[0]);
              });
            }}
          >
            <h2>Find a property</h2>
            <div className={s.fields}>
              <label>
                Street address
                <input
                  required
                  autoComplete="off"
                  maxLength={90}
                  {...field("streetAddress")}
                />
              </label>
              <label>
                Suburb
                <input required maxLength={38} {...field("suburb")} />
              </label>
              <div className={s.row}>
                <label>
                  State
                  <select {...field("state")}>
                    {["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"].map(
                      (t) => (
                        <option key={t}>{t}</option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  Postcode
                  <input
                    required
                    inputMode="numeric"
                    pattern="[0-9]{4}"
                    maxLength={4}
                    {...field("postcode")}
                  />
                </label>
              </div>
              <button disabled={busy} className={s.primary}>
                Find property <span>→</span>
              </button>
            </div>
            <small>
              Test mode · Use the example or a fictional address. Search results
              may be simulated.
            </small>
          </form>
          <section className={s.history}>
            <h2>My reports</h2>
            {!history.reports.length && (
              <p>Reports you create will appear here.</p>
            )}
            {history.reports.map((r) => (
              <button
                key={r.id}
                aria-pressed={r.id === view?.id}
                onClick={() => setView(r)}
              >
                <strong>{r.addressLabel}</strong>
                <small>
                  {names[r.product]} · {date(r.requestedAt)}
                </small>
              </button>
            ))}
            {history.nextCursor && (
              <button
                onClick={() =>
                  void run(async () => {
                    const next = await request<M["ReportHistory"]>(
                      "/reports?cursor=" + history.nextCursor,
                    );
                    setHistory({
                      ...next,
                      reports: history.reports.concat(next.reports),
                    });
                  })
                }
              >
                Load older reports
              </button>
            )}
          </section>
        </aside>
        <div aria-live="polite" className={s.main}>
          {error && <p role="alert">{error}</p>}
          {matches?.length === 0 && (
            <p>No matches. Check the street and suburb.</p>
          )}
          {matches &&
            matches.length > 1 &&
            matches.map((m) => (
              <button key={m.propertyId} onClick={() => setSelected(m)}>
                {m.matchedAddress}
              </button>
            ))}
          {selected && (
            <section className={s.card}>
              <span className={s.label}>Selected property</span>
              <h2>{selected.matchedAddress}</h2>
              <div className={s.actions}>
                {(Object.keys(names) as Product[]).map((k) => (
                  <button
                    disabled={busy}
                    className={k === "cma" ? s.primary : s.secondary}
                    key={k}
                    onClick={() => order(k)}
                  >
                    {k === "cma" ? "Generate CMA" : names[k]}
                  </button>
                ))}
              </div>
            </section>
          )}
          {!view && !selected && (
            <section className={s.hero}>
              <div className={s.tag}>Archistar · Preview</div>
              <h2>
                What’s selling <em>nearby?</em>
              </h2>
              <p>
                Find a property to see how a comparative market analysis works,
                then explore zoning, development and hazards.
              </p>
              <div className={s.illustration} aria-hidden="true">
                {[42, 58, 48, 71, 62, 78, 67, 90, 79, 98].map((h, i) => (
                  <i key={i} style={{ height: h + "%" }} />
                ))}
              </div>
              <small>Illustration only · No live sales data</small>
            </section>
          )}
          {view && <Result report={view} />}
        </div>
      </div>
    </>
  );
}
function Result({ report: r }: { report: M["Report"] }) {
  if (r.status !== "ready") return <p>Report status · {r.status}</p>;
  return (
    <article className={s.card}>
      <span className={s.label}>{r.attribution}</span>
      <h2>{names[r.product]}</h2>
      <p>{r.addressLabel}</p>
      <p className={s.notice}>{r.disclaimer}</p>
      {r.product === "cma" && r.cma && (
        <>
          {r.cma.range && (
            <div className={s.range}>
              <small>Simulated price range</small>
              {money(r.cma.range.lowAudCents)} –{" "}
              {money(r.cma.range.highAudCents)}
            </div>
          )}
          <h3>Comparable sales</h3>
          <div className={s.scroll}>
            <table>
              <thead>
                <tr>
                  <th>Property</th>
                  <th>Sold</th>
                  <th>Distance</th>
                  <th>Land</th>
                  <th>Price</th>
                </tr>
              </thead>
              <tbody>
                {r.cma.sales.map((x) => (
                  <tr key={x.label}>
                    <td>{x.label}</td>
                    <td>{date(x.soldOn)}</td>
                    <td>{x.distanceMetres} m</td>
                    <td>{x.landM2} m²</td>
                    <td>{money(x.priceAudCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {r.product !== "cma" &&
        r.facts?.map((f, i) => (
          <div className={s.fact} key={i}>
            <strong>{f.topic}</strong>
            <p>{f.detail}</p>
          </div>
        ))}
      {r.delivery === "pdf" && (
        <a
          className={s.secondary}
          href={api + "/reports/" + r.id + "/pdf"}
          target="_blank"
          rel="noreferrer"
        >
          Open sample PDF ↗
        </a>
      )}
    </article>
  );
}
