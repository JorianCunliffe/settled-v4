"use client";
import { useState, type FormEvent } from "react";
import {
  stateMeta,
  journeyStates,
  type JourneyState,
  type SellerJourney,
} from "@/lib/seller-journey";
import { stamp, type Dashboard, type Campaign } from "@/lib/campaigns/model";
import {
  averageRating,
  hasFinal,
  reached,
  type SellerFeedback,
  type Rating,
  type PrivateNote,
} from "@/lib/campaigns/ratings";
import css from "./SellerRatings.module.scss";

type Submit = (kind: string, fields: Record<string, string>) => void;
const name = (stage: JourneyState) => stateMeta[stage].label;
const stars = [1, 2, 3, 4, 5];

export function Score({ rows }: { rows: Rating[] }) {
  return (
    <span className={css.score}>
      {rows.length ? (
        <>
          <span aria-hidden="true">★</span> {averageRating(rows)} / 5 ·{" "}
          {rows.length} {rows.length === 1 ? "rating" : "ratings"}
        </>
      ) : (
        "No seller ratings yet"
      )}
    </span>
  );
}

export function RatingList({
  rows,
  title = "Seller ratings",
}: {
  rows: Rating[];
  title?: string;
}) {
  return (
    <div className={css.list}>
      <div className={css.heading}>
        <b>{title}</b>
        <Score rows={rows} />
      </div>
      {journeyStates.map((stage) => {
        const entries = rows.filter((r) => r.stage === stage);
        if (!entries.length) return null;
        return (
          <details key={stage}>
            <summary>
              {name(stage)} <Score rows={entries} />
            </summary>
            {entries.map((r, i) => (
              <div className={css.entry} key={i}>
                <b aria-label={r.stars + " out of 5 stars"}>
                  {"★".repeat(r.stars)}
                  {"☆".repeat(5 - r.stars)}
                </b>
                <p>{r.comment || "No comment"}</p>
              </div>
            ))}
          </details>
        );
      })}
    </div>
  );
}

function PrivateNotes({ notes }: { notes: PrivateNote[] }) {
  return (
    <>
      {[...notes].reverse().map((note, i) => (
        <div key={i} className={css.entry}>
          <small>
            {name(note.stage)} · {stamp(note.at)}
          </small>
          <p>{note.text}</p>
        </div>
      ))}
    </>
  );
}

export function SellerEditor({
  journey,
  feedback,
  send,
  direct = false,
  initial,
  agent,
  closed = false,
}: {
  journey: SellerJourney;
  feedback?: SellerFeedback;
  send: Submit;
  direct?: boolean;
  initial?: JourneyState;
  agent?: string;
  closed?: boolean;
}) {
  const stages = reached(journey);
  const [stage, select] = useState(initial || journey.currentState);
  const current = feedback?.ratings.find((r) => r.stage === stage);
  const final = stage === "settled";
  const required = final && !closed && !hasFinal(feedback);
  const [drafts, setDrafts] = useState<
    Partial<Record<JourneyState, { stars: number; comment: string }>>
  >({});
  const draft = drafts[stage] || {
    stars: current?.stars || 0,
    comment: current?.comment || "",
  };
  const [privateDraft, setPrivate] = useState("");
  const notes = feedback?.notes || [];
  const [sent, setSent] = useState(-1);
  const saved =
    current &&
    current.stars === draft.stars &&
    current.comment === draft.comment.trim();
  function rate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    send("rating", {
      stage,
      stars: String(draft.stars),
      comment: draft.comment.trim(),
    });
  }
  function note(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSent(notes.length);
    send("privateNote", { stage, text: privateDraft.trim() });
  }
  const sentNote = sent >= 0 && notes.length > sent;
  return (
    <div className={css.editor}>
      <div className={css.heading}>
        <h2>{final ? "Final review" : "Rate this stage"}</h2>
        <span className={css.badge}>
          {required
            ? "Required for handover"
            : current
              ? "Review saved"
              : "Optional"}
        </span>
      </div>
      <p>
        {direct
          ? "Tell us about your direct sale through Settled."
          : agent
            ? "Your experience with " + agent + "."
            : "Your experience with Settled so far."}
      </p>
      <label>
        Sale stage
        <select
          value={stage}
          onChange={(e) => select(e.target.value as JourneyState)}
        >
          {stages.map((s) => (
            <option value={s} key={s}>
              {name(s)}
              {feedback?.ratings.some((r) => r.stage === s) ? " · Rated" : ""}
            </option>
          ))}
        </select>
      </label>
      <form aria-label="Seller rating" onSubmit={rate}>
        <fieldset>
          <legend>{final ? "Final star rating" : "Star rating"}</legend>
          <div className={css.stars}>
            {stars.map((n) => (
              <label key={n}>
                <input
                  type="radio"
                  name="stars"
                  value={n}
                  required
                  aria-label={n === 1 ? "1 star" : n + " stars"}
                  checked={draft.stars === n}
                  onChange={() =>
                    setDrafts({ ...drafts, [stage]: { ...draft, stars: n } })
                  }
                />
                <span aria-hidden="true" data-lit={draft.stars >= n}>
                  ★
                </span>
              </label>
            ))}
            <small aria-live="polite">
              {draft.stars ? draft.stars + " / 5" : ""}
            </small>
          </div>
        </fieldset>
        <label>
          Public comment {final ? "(required)" : "(optional)"}
          <textarea
            name="comment"
            rows={3}
            maxLength={1200}
            required={final}
            value={draft.comment}
            placeholder="What went well? What could improve?"
            onChange={(e) =>
              setDrafts({
                ...drafts,
                [stage]: { ...draft, comment: e.target.value },
              })
            }
          />
        </label>
        <small>
          {direct
            ? "This review is about the platform and stays separate from agent scores."
            : "Signed-in sellers choosing an agent can see these stars and this comment once an agent is appointed. Your name and address are omitted."}{" "}
          Leave out personal details.
        </small>
        <div className={css.actions}>
          <button
            type="submit"
            disabled={
              !!saved || !draft.stars || (final && !draft.comment.trim())
            }
          >
            {current ? "Update rating" : "Save rating"}
          </button>
          {saved && (
            <small role="status">✓ Rating saved for {name(stage)}</small>
          )}
        </div>
      </form>
      <div className={css.private}>
        <h3>Private notes to Settled</h3>
        <small>
          Only you and Settled administrators can see these notes. You can send
          one without reviewing the stage.
        </small>
        <form aria-label="Private note to Settled" onSubmit={note}>
          <label>
            Private note (optional)
            <textarea
              name="text"
              rows={2}
              required
              maxLength={2000}
              placeholder="Tell Settled privately…"
              value={sentNote ? "" : privateDraft}
              onChange={(e) => {
                setSent(-1);
                setPrivate(e.target.value);
              }}
            />
          </label>
          <div className={css.actions}>
            <button type="submit" disabled={sentNote || !privateDraft.trim()}>
              Send private note
            </button>
            {sentNote && (
              <small role="status">✓ Private note sent to Settled</small>
            )}
          </div>
        </form>
        <PrivateNotes notes={notes} />
      </div>
    </div>
  );
}

export function CampaignRatings({
  d,
  s,
  send,
}: {
  d: Dashboard;
  s: Campaign;
  send: Submit;
}) {
  const record = d.sellerFeedback[s.id];
  const agent = d.agents.find((a) => a.id === s.agent);
  if (d.role === "seller")
    return (
      <section id="seller-review">
        <SellerEditor
          journey={s.journey}
          feedback={record}
          send={send}
          direct={s.direct}
          agent={agent?.name}
          closed={!!s.sold?.closed}
        />
      </section>
    );
  if (!record) return null;
  return (
    <section>
      <RatingList
        rows={record.ratings}
        title={s.direct ? "Direct sale feedback" : "Seller ratings"}
      />
      {d.role === "admin" && !!record.notes.length && (
        <div className={css.private}>
          <h3>Private notes to Settled</h3>
          <PrivateNotes notes={record.notes} />
        </div>
      )}
    </section>
  );
}

export function PrivateInbox({
  d,
  choose,
}: {
  d: Dashboard;
  choose: (s: Campaign) => void;
}) {
  if (d.role !== "admin") return null;
  const messages = d.sales
    .flatMap((s) =>
      (d.sellerFeedback[s.id]?.notes || []).map((note) => ({ s, note })),
    )
    .sort((a, b) => b.note.at.localeCompare(a.note.at));
  const portal = d.portalNotes || [];
  if (!messages.length && !portal.length) return null;
  return (
    <section>
      <details>
        <summary>
          Private seller notes · {messages.length + portal.length}
        </summary>
        <small>Settled administrators only</small>
        {messages.map(({ s, note }, i) => (
          <div className={css.entry} key={i}>
            <button type="button" onClick={() => choose(s)}>
              <b>
                {s.journey.sellerName} · {s.journey.propertyAddress} ↗
              </b>
            </button>
            <PrivateNotes notes={[note]} />
          </div>
        ))}
        {portal.map(({ seller, note }, i) => (
          <div key={i} className={css.entry}>
            <b>{seller} · Sale plan</b>
            <PrivateNotes notes={[note]} />
          </div>
        ))}
      </details>
    </section>
  );
}
