"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { actorLabels, stateMeta } from "@/lib/seller-journey";
import {
  roles,
  stamp,
  type Campaign,
  type Dashboard,
  type Mail,
  type Party,
} from "@/lib/campaigns/model";
import { bridgeNext } from "@/lib/campaigns/bridge";
import { prompt } from "@/lib/campaigns/extract";
import css from "./Dashboard.module.scss";
import styles from "./Inbox.module.scss";

type Props = {
  d: Dashboard;
  s: Campaign;
  send: (kind: string, fields?: Record<string, string>) => Promise<boolean>;
  changeRole: (role: Party) => void;
};
const parties: Party[] = ["seller", "agent"];
const steps = ["options", "choice", "booking", "delivery", "approval", "done"];
const stepNames = ["Options", "Choice", "Booking", "Photos", "Review"];
const maxBytes = 2 * 1024 * 1024;
const imageTypes = ["image/jpeg", "image/png"];
const attachmentTypes = ["application/pdf", ...imageTypes];
const size = (bytes: number) =>
  bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.ceil(bytes / 1024) + " KB";

function encode(file: File) {
  return new Promise<{ name: string; type: string; data: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => reject(new Error("Unable to read the attachment."));
    reader.onload = () =>
      resolve({
        name: file.name,
        type: file.type,
        data: String(reader.result).split(",")[1],
      });
    reader.readAsDataURL(file);
  });
}

function Attachments({
  sale,
  files,
  reviewCopies,
}: {
  sale: string;
  files: Mail["files"];
  reviewCopies: boolean;
}) {
  const [show, setShow] = useState(false);
  if (!files?.length) return null;
  const url = (file: string) => "/api/campaigns/files?" + new URLSearchParams({ sale, file });
  const photos = reviewCopies ? files.filter((file) => file.type === "image/jpeg") : [];
  return (
    <div className={styles.actions}>
      {photos.length > 0 && (
        <button
          type="button"
          className={css.secondary}
          aria-expanded={show}
          onClick={() => setShow(!show)}
        >
          {show ? "Hide" : "View"} private photos ({photos.length})
        </button>
      )}
      {/* Keep these requests in the signed-in browser and out of the image optimiser cache. */}
      {show &&
        photos.map((file) => (
          <Image
            key={file.id}
            unoptimized
            src={url(file.id)}
            alt={"Review copy of " + file.name}
            width={960}
            height={640}
            style={{ width: "100%", height: "auto", borderRadius: 9 }}
          />
        ))}
      {files.map((file) => (
        <a key={file.id} className={styles.file} href={url(file.id)} download={file.name}>
          ↓ {file.name} ({size(file.size)}){file.inline && " · Embedded in email"}
        </a>
      ))}
    </div>
  );
}

function Addresses({
  d,
  s,
  send,
  party,
  active,
}: Omit<Props, "changeRole"> & {
  party?: Party;
  active: boolean;
}) {
  const [code, setCode] = useState("");
  const canVerify =
    !d.demo && d.relay && s.mailPilot && !!s.journey.appointedAgentId && !s.sold?.closed;
  const pending = party && s.relayConsent?.[party] && !s.relayVerified?.[party];
  return (
    <details open={Boolean(canVerify && !active)} className={styles.addresses}>
      <summary>
        {canVerify && !active
          ? "Verify both inboxes to enable forwarding"
          : "Settled email addresses"}
      </summary>
      {parties.map((who) => (
        <div key={who} className={css.line}>
          <div>
            <small>{roles[who]}</small>
            {active && party && party !== who ? (
              <a href={"mailto:" + s.aliases[who]}>{s.aliases[who]}</a>
            ) : (
              s.aliases[who]
            )}
          </div>
          {canVerify && (
            <span className={s.relayVerified?.[who] ? css.pill : css.hot}>
              {s.relayVerified?.[who] ? "Verified" : "Pending"}
            </span>
          )}
        </div>
      ))}
      {canVerify && s.relayDisabled && (
        <p>Forwarding is paused. Both participants must verify again to receive new addresses.</p>
      )}
      {active && (
        <p>
          Send to the other person’s Settled address from your verified inbox. Reply normally to
          continue this conversation.
          {d.textOnly &&
            " Email attachments are withheld. Share photos here in Settled for review."}
        </p>
      )}
      {canVerify && party && !s.relayVerified?.[party] && (
        <>
          <p>
            {d.textOnly
              ? "Settled stores plain text and private copies of photos you upload here for this sale. Attachments sent by email stay in Resend and are withheld."
              : "Settled stores messages and attachments for this sale."}{" "}
            The seller, agent and authorised staff can review these records. Settled analyses the
            conversation to update tasks and may use AI. You can stop forwarding here.
          </p>
          <button
            type="button"
            className={css.secondary}
            onClick={() => send("requestVerification")}
          >
            {pending ? "Resend verification code" : "I agree, send me a code"}
          </button>
          {pending && (
            <form
              aria-label="Verify inbox"
              onSubmit={(e) => {
                e.preventDefault();
                void send("verifyInbox", { code });
              }}
            >
              <label>
                Six-digit code from your email (valid for 10 minutes)
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                />
              </label>
              <button className={css.primary}>Verify inbox</button>
            </form>
          )}
        </>
      )}
      {canVerify && (active || (party && s.relayConsent?.[party])) && (
        <button
          type="button"
          className={css.secondary}
          onClick={() => {
            if (
              window.confirm(
                "Stop forwarding for both participants in this sale? Existing records will be retained.",
              )
            )
              void send("disableRelay");
          }}
        >
          Stop forwarding
        </button>
      )}
    </details>
  );
}

export function Inbox({ d, s, send, changeRole }: Props) {
  const [filter, setFilter] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [parent, setParent] = useState("");
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const compose = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const party = !s.direct && (d.role === "seller" || d.role === "agent") ? d.role : undefined;
  const recipient: Party = party === "agent" ? "seller" : "agent";
  const title = "Send to " + recipient;
  const stage = s.journey.currentState;
  const active = Boolean(
    !d.demo &&
    d.relay &&
    s.contactApproved &&
    !s.relayDisabled &&
    s.journey.appointedAgentId &&
    !s.sold?.closed,
  );
  const reviewCopies = !!d.textOnly && !d.demo;
  const allowedTypes = reviewCopies ? imageTypes : attachmentTypes;
  const canUpload = !!party && (d.demo || active);
  const messages = s.mail.filter((m) => !filter || m.stage === filter).reverse();
  const byId = new Map(s.mail.map((m) => [m.id, m]));
  const reply = byId.get(parent);
  const photo = s.bridge?.photo;
  const selected = photo?.options.find((o) => o.id === photo.selected);
  const prep = !s.direct && stage === "prep_in_progress";
  const step = photo?.step || "options";
  const demoDate = new Date(Date.parse(d.asOf) + 10 * 86400000).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Australia/Brisbane",
  });
  const owner = photo?.owner || "agent";
  const demo = Boolean(d.demo && s.bridgeExample && prep);
  const progress = useRef<HTMLElement>(null);
  // The role switch sits above the inbox on small screens. Keep the next
  // demo action in sight while leaving the normal mailbox scroll untouched.
  useEffect(() => {
    if (!demo || !window.matchMedia("(max-width: 880px)").matches) return;
    const frame = requestAnimationFrame(() => {
      progress.current?.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [demo, party, step, s.mail.length]);
  const position = steps.indexOf(step);
  const next = bridgeNext(s);
  const events = [...(s.bridge?.events || [])].reverse();
  const review = events.filter(
    (e) =>
      e.actions?.some((a) => a.role === d.role) &&
      (e.status === "review" || e.status === "suggested"),
  );
  const source = (id: string) => {
    setFilter("");
    requestAnimationFrame(() => {
      const target = document.getElementById("message-" + id);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center" });
    });
  };

  function draft(id = "", text = "", newSubject = "") {
    const m = byId.get(id);
    if (
      (body.length || files.length || (subject && !reply)) &&
      !window.confirm("Replace your current draft and remove any attachments?")
    )
      return;
    if (picker.current) picker.current.value = "";
    setFiles([]);
    setNotice("");
    setProblem("");
    setParent(m?.id || "");
    setSubject(m ? ("Re: " + m.subject.replace(/^(re:\s*)+/i, "")).slice(0, 150) : newSubject);
    setBody(text);
    compose.current?.focus({ preventScroll: true });
    compose.current?.scrollIntoView({ block: "center" });
  }

  async function submit() {
    if (sending) return;
    setProblem("");
    setNotice("");
    if (!body.trim() || !subject.trim()) return setProblem("Enter a subject and message.");
    if (files.length && !canUpload)
      return setProblem("Remove the files or verify both inboxes before sharing.");
    if (files.length > 8) return setProblem("Attach up to eight files.");
    if (files.some((file) => !allowedTypes.includes(file.type) || !file.size))
      return setProblem(
        reviewCopies ? "Choose a non-empty JPG or PNG." : "Choose a non-empty PDF, JPG or PNG.",
      );
    if (files.reduce((n, f) => n + f.size, 0) > maxBytes)
      return setProblem(
        reviewCopies
          ? "Use up to 2 MiB of photos in total."
          : "Keep attachments under 2 MB in total.",
      );
    setSending(true);
    try {
      const values: Record<string, string> = { subject, body };
      if (parent) values.parentId = parent;
      if (files.length) values.files = JSON.stringify(await Promise.all(files.map(encode)));
      if (await send("mail", values)) {
        setSubject("");
        setBody("");
        setParent("");
        setFiles([]);
        setFilter("");
        if (picker.current) picker.current.value = "";
        setNotice(
          reviewCopies && files.length
            ? "Review copies saved in Settled. Check the email notice’s delivery status below."
            : active
              ? "Message saved. Check the delivery status below."
              : "Message saved in this property mailbox.",
        );
      }
    } catch {
      setProblem("Unable to prepare the files. Check the attachments and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.inbox}>
      <section>
        <div className={css.between}>
          <h2>Property mailbox</h2>
          <span className={active ? css.pill : styles.muted}>
            {active
              ? "Email forwarding on"
              : s.relayDisabled
                ? "Forwarding stopped"
                : "Private in-app delivery only"}
          </span>
        </div>
        <small>
          {s.direct
            ? "Direct sale. Updates appear here in Settled."
            : d.demo && s.bridgeExample
              ? "Use the sample conversation to try both sides. Nothing leaves this private demo."
              : d.demo
                ? "Private demonstration. Messages stay in this session."
                : "Settled records messages for this property and uses " +
                  (d.ai ? "AI and rules" : "rules") +
                  " to identify next steps."}
        </small>
        {!s.direct && d.role === "admin" && !d.demo && !s.sold?.closed && (
          <details>
            <summary>Assign a concierge</summary>
            <form
              aria-label="Assign concierge"
              onSubmit={(e) => {
                e.preventDefault();
                const id = String(new FormData(e.currentTarget).get("coordinatorId") || "").trim();
                if (
                  id &&
                  window.confirm("Give this concierge access to this sale and correspondence?")
                )
                  void send("assignCoordinator", { coordinatorId: id });
              }}
            >
              <label>
                Concierge account ID
                <input
                  name="coordinatorId"
                  required
                  maxLength={120}
                  defaultValue={s.coordinatorId}
                />
              </label>
              <button className={css.secondary}>Assign concierge</button>
            </form>
          </details>
        )}
        {!s.direct && <Addresses d={d} s={s} send={send} party={party} active={active} />}
      </section>

      <div className={styles.columns}>
        <div className={styles.panel}>
          {party && !s.sold?.closed && (
            <section className={styles.compose}>
              <h2>{reply ? "Reply to " + recipient : "New message"}</h2>
              {reply && (
                <div className={styles.reference}>
                  <button type="button" onClick={() => source(reply.id)}>
                    ↳ {reply.subject}
                  </button>
                  <small>{reply.body.slice(0, 180)}</small>
                  <button type="button" className={styles.link} onClick={() => draft()}>
                    Start new message
                  </button>
                </div>
              )}
              <form
                aria-label={title}
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <label>
                  Subject
                  <input
                    name="subject"
                    required
                    maxLength={150}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                  />
                </label>
                <label>
                  Message
                  <textarea
                    name="body"
                    ref={compose}
                    rows={4}
                    required
                    maxLength={4000}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                  />
                </label>
                {canUpload ? (
                  <label>
                    {reviewCopies
                      ? "Share up to 8 review photos (JPG or PNG, 2 MiB total)"
                      : "Attach PDF, JPG or PNG (2 MB total)"}
                    <input
                      type="file"
                      ref={picker}
                      multiple
                      accept={allowedTypes.join(",")}
                      aria-describedby={reviewCopies ? "review-copy-help" : undefined}
                      onChange={(e) => setFiles(Array.from(e.target.files || []))}
                    />
                  </label>
                ) : (
                  <small>File sharing becomes available when both inboxes are verified.</small>
                )}
                {reviewCopies && canUpload && (
                  <small id="review-copy-help">
                    Settled saves private JPEG copies without metadata. Keep your originals. The
                    email contains your message and a notice to view photos in Settled. Attachments
                    sent by email are withheld.
                  </small>
                )}
                {files.length > 0 && (
                  <div className={styles.actions}>
                    {files.map((f, i) => (
                      <button
                        type="button"
                        key={i}
                        className={styles.file}
                        aria-label={"Remove " + f.name}
                        onClick={() => {
                          setFiles(files.filter((_, n) => n !== i));
                          if (picker.current) picker.current.value = "";
                        }}
                      >
                        {f.name} ({size(f.size)}) ×
                      </button>
                    ))}
                  </div>
                )}
                <div className={styles.actions}>
                  <button className={css.primary} disabled={sending}>
                    {title}
                  </button>
                  <small>
                    {active
                      ? reviewCopies
                        ? "Email forwards text only"
                        : "Also forwarded by email"
                      : "In Settled only"}
                  </small>
                </div>
                {problem && (
                  <p role="alert" className={css.warn}>
                    {problem}
                  </p>
                )}
                {notice && <small role="status">{notice}</small>}
              </form>
            </section>
          )}

          <section className={styles.correspondence}>
            <div className={css.between}>
              <h2>Correspondence ({messages.length})</h2>
              <select
                aria-label="Filter by stage"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="">All stages</option>
                {Array.from(new Set(s.journey.timeline.map((e) => e.to))).map((st) => (
                  <option key={st} value={st}>
                    {stateMeta[st].label}
                  </option>
                ))}
              </select>
            </div>
            {messages.map((m) => {
              const previous = m.parentId && byId.get(m.parentId);
              return (
                <article key={m.id} tabIndex={-1} id={"message-" + m.id}>
                  <div className={css.between}>
                    <small>
                      {m.from === "system" ? "Settled" : actorLabels[m.from]} → {actorLabels[m.to]}{" "}
                      · {stamp(m.at)}
                    </small>
                    <small
                      className={
                        /fail|retry|bounce|complaint|held|delay/i.test(m.delivery) ? css.warn : ""
                      }
                    >
                      {m.delivery}
                    </small>
                  </div>
                  {previous && (
                    <button
                      type="button"
                      className={styles.link}
                      onClick={() => source(previous.id)}
                    >
                      In reply to {previous.subject}
                    </button>
                  )}
                  <h3>{m.subject}</h3>
                  <p className={styles.body}>{m.body}</p>
                  <Attachments sale={s.id} files={m.files} reviewCopies={reviewCopies} />
                  <div className={styles.actions}>
                    {party && !s.sold?.closed && m.from !== "system" && (
                      <button type="button" className={css.secondary} onClick={() => draft(m.id)}>
                        {m.from === party ? "Follow up" : "Reply"}
                      </button>
                    )}
                    <small>{stateMeta[m.stage].label}</small>
                  </div>
                  <details>
                    <summary>Extracted details · {m.facts.source}</summary>
                    <p>{m.facts.summary}</p>
                    {Object.entries(m.facts.fields).map(([k, v]) => (
                      <div key={k} className={css.line}>
                        <b>{k}</b>
                        {v}
                      </div>
                    ))}
                    {m.facts.next && <p>Next · {m.facts.next}</p>}
                    {(d.demo || d.role === "admin") && <small>{prompt(m.stage, m.from)}</small>}
                  </details>
                </article>
              );
            })}
            {!messages.length && <p>No correspondence in this view.</p>}
          </section>
        </div>
        <div className={styles.panel}>
          {prep && (
            <section ref={progress} className={styles.progress}>
              <span className={css.eyebrow}>
                Photography {photo && " / List " + photo.revision}
              </span>
              <h2 aria-live="polite">
                {next ||
                  (step === "done" ? "Photos approved" : "Agent · Send photographer options")}
              </h2>
              <ol className={styles.steps}>
                {stepNames.map((label, index) => (
                  <li
                    key={label}
                    aria-current={index === position ? "step" : undefined}
                    data-complete={index < position}
                  >
                    <span>{index < position ? "✓" : index + 1}</span>
                    {label}
                  </li>
                ))}
              </ol>
              {photo ? (
                <>
                  {selected ? (
                    <p>
                      <b>{selected.name} selected</b>
                    </p>
                  ) : (
                    <div className={styles.options}>
                      {photo.options.map((o) => (
                        <p key={o.id}>
                          <b>{o.id}</b> {o.name}
                        </p>
                      ))}
                    </div>
                  )}
                  {photo.booking && <p>{photo.booking}</p>}
                  {photo.due && (
                    <p className={photo.due < d.asOf ? css.warn : ""}>
                      {photo.due < d.asOf ? "Overdue" : "Promised by"} · {stamp(photo.due)} AEST
                    </p>
                  )}
                  <button
                    type="button"
                    className={styles.link}
                    onClick={() => source(photo.sourceId)}
                  >
                    View source email
                  </button>
                  {party === "seller" && step === "choice" && !photo.hold && (
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={css.secondary}
                        onClick={() => draft(photo.requestId)}
                      >
                        Reply to options
                      </button>
                    </div>
                  )}
                  {reviewCopies &&
                    canUpload &&
                    party === "agent" &&
                    step === "delivery" &&
                    !photo.hold && (
                      <div className={styles.guide}>
                        <small>
                          Upload the complete set here so the seller can review it in Settled.
                        </small>
                        <button
                          type="button"
                          className={css.secondary}
                          onClick={() => draft(photo.sourceId, "Here are the photos for review.")}
                        >
                          Draft photo delivery
                        </button>
                      </div>
                    )}
                  {step === "done" && (
                    <p>Complete the separate marketing copy approval in Journey.</p>
                  )}
                  {d.role === "agent" && !photo.hold && s.bridge?.mode === "auto" && (
                    <details>
                      <summary>Automatic stage change · {s.prepMandate ? "On" : "Off"}</summary>
                      <p>
                        This applies to the current sale and preparation requirements only.
                        Publication needs separate approval.
                      </p>
                      <button
                        type="button"
                        className={css.secondary}
                        onClick={() => send("togglePrepMandate")}
                      >
                        {s.prepMandate
                          ? "Cancel automatic move"
                          : "Move to Ready to List when all preparation tasks are approved"}
                      </button>
                    </details>
                  )}
                </>
              ) : (
                <p>
                  Send two photographers labelled A and B. The seller can reply with their choice.
                  Fees require separate approval.
                </p>
              )}
              {demo && step !== "done" && (
                <div className={styles.guide}>
                  <span className={css.eyebrow}>Private demo / {roles[d.role]} view</span>
                  {!photo && party !== owner && (
                    <small>
                      Start as the agent and send the sample options. Then switch back to the seller
                      to reply.
                    </small>
                  )}
                  {party !== owner ? (
                    <button type="button" className={css.primary} onClick={() => changeRole(owner)}>
                      Continue as {owner}
                    </button>
                  ) : photo?.hold || step === "approval" ? (
                    <p>Open the source and review the pending action below.</p>
                  ) : (
                    <>
                      <small>
                        {step === "delivery"
                          ? "Add a sample JPG or PNG before sending."
                          : "Choose a draft, edit it if you like, then send it."}
                      </small>
                      <div className={styles.actions}>
                        {!photo ? (
                          <button
                            type="button"
                            className={css.secondary}
                            onClick={() =>
                              draft(
                                "",
                                "Here are two photographers. Which do you prefer?\nA. Northlight Studio\nB. Coast Photography",
                                "Photographer options",
                              )
                            }
                          >
                            Draft photographer options
                          </button>
                        ) : step === "choice" ? (
                          photo.options.map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              className={css.secondary}
                              onClick={() => draft(photo.requestId, "Let’s go with " + o.id + ".")}
                            >
                              Draft reply for {o.id}
                            </button>
                          ))
                        ) : step === "booking" && selected ? (
                          <>
                            {!photo.due && (
                              <button
                                type="button"
                                className={css.secondary}
                                onClick={() => draft(photo.sourceId, "I’ll confirm by Friday.")}
                              >
                                Draft a promise
                              </button>
                            )}
                            <button
                              type="button"
                              className={css.secondary}
                              onClick={() =>
                                draft(
                                  photo.sourceId,
                                  selected.name + " is booked for " + demoDate + " at 4 pm.",
                                )
                              }
                            >
                              Draft booking confirmation
                            </button>
                          </>
                        ) : step === "delivery" ? (
                          <button
                            type="button"
                            className={css.secondary}
                            onClick={() => draft(photo.sourceId, "Here are the photos for review.")}
                          >
                            Draft photo delivery
                          </button>
                        ) : null}
                      </div>
                    </>
                  )}
                </div>
              )}
              {demo && s.mail.length > 0 && (
                <details>
                  <summary>Start the example again</summary>
                  <p>
                    A fresh private demo replaces this session. You will lose access to all changes
                    and files in the current demo.
                  </p>
                  <form
                    method="post"
                    action="/api/auth/demo?from=%2Fdashboard%3Fview%3Dbridge"
                    onSubmit={(e) => {
                      if (!window.confirm("End this demo and start a fresh private session?"))
                        e.preventDefault();
                    }}
                  >
                    <button type="submit" className={css.secondary}>
                      Start a fresh private demo
                    </button>
                  </form>
                </details>
              )}
            </section>
          )}

          {review.length > 0 && (
            <section className={styles.review}>
              <div className={css.between}>
                <h2>Your review</h2>
                <span className={css.hot}>{review.length} pending</span>
              </div>
              {review.map((event) => (
                <article key={event.id}>
                  <b>{event.kind}</b>
                  <p>{event.detail}</p>
                  {event.due && (
                    <small className={event.due < d.asOf ? css.warn : ""}>
                      Due {stamp(event.due)} AEST
                    </small>
                  )}
                  {event.quote && <p className={styles.quote}>{event.quote}</p>}
                  <Attachments
                    sale={s.id}
                    reviewCopies={reviewCopies}
                    files={byId
                      .get(event.mailId)
                      ?.files?.filter(
                        (file) =>
                          !event.actions?.some((a) => a.action === "approve") ||
                          photo?.files?.includes(file.id),
                      )}
                  />
                  <button
                    type="button"
                    className={styles.link}
                    onClick={() => source(event.mailId)}
                  >
                    View message
                  </button>
                  <div className={styles.actions}>
                    {event.actions
                      ?.filter((a) => a.role === d.role)
                      .map((a) => (
                        <button
                          key={a.action}
                          type="button"
                          className={css.secondary}
                          onClick={() =>
                            send("bridgeReview", {
                              findingId: event.id,
                              action: a.action,
                            })
                          }
                        >
                          {a.label}
                        </button>
                      ))}
                  </div>
                </article>
              ))}
            </section>
          )}

          {!s.direct && (
            <section className={styles.activity}>
              <h2>Email activity</h2>
              {s.bridge?.mode === "observe" && (
                <p>Suggestions only. Your checklist stays unchanged.</p>
              )}
              {!events.length && (
                <p>As messages arrive, decisions, commitments and supporting files appear here.</p>
              )}
              {events.map((event) => (
                <div key={event.id} className={styles.event}>
                  <small>
                    {stamp(event.at)} · {stateMeta[event.stage].label}
                  </small>
                  <b>{event.kind}</b> ·{" "}
                  {event.status === "review" ? "Awaiting review" : event.status}
                  <p>{event.detail}</p>
                  {event.owner && (
                    <small>
                      {roles[event.owner]}
                      {event.due && " · Due " + stamp(event.due) + " AEST"}
                    </small>
                  )}
                  {event.review && (
                    <small>
                      {roles[event.review.actor]} reviewed this on {stamp(event.review.at)}
                    </small>
                  )}
                  <button
                    type="button"
                    className={styles.link}
                    onClick={() => source(event.mailId)}
                  >
                    View message
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
